import argon2 from "argon2";
import { UserModel } from "../models/user.model";
import { AppError } from "../utils/appError";
import { isValidObjectId } from "mongoose";
import { redis } from "../config/redis";
import { CreateStaffBody, UpdateStaffBody } from "../validators/staff.validator";

/** Create a new receptionist account (admin only — Q31) */
export async function createReceptionist(data: CreateStaffBody) {
  const exists = await UserModel.exists({ email: data.email });
  if (exists) throw new AppError(409, "Email already in use");

  const passwordHash = await argon2.hash(data.password);

  let staff;
  try {
    staff = await UserModel.create({
      name: data.name,
      email: data.email,
      password: passwordHash,
      role: "receptionist", // role is always receptionist — only seed creates admins
      isActive: true,
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new AppError(409, "Email already in use");
    throw err;
  }

  // Never return the password hash
  return {
    id: staff._id,
    name: staff.name,
    email: staff.email,
    role: staff.role,
    isActive: staff.isActive,
  };
}

/** List all staff accounts — password excluded by projection */
export async function listStaff() {
  return UserModel.find({}).select("-password").sort({ createdAt: -1 }).lean();
}

/** Revoke every refresh token of a user so they cannot get new access tokens */
async function revokeSessions(userId: string) {
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(cursor, "MATCH", `refresh:${userId}:*`, "COUNT", 100);
    cursor = next;
    if (keys.length) await redis.del(...keys);
  } while (cursor !== "0");
}

/** Only receptionists can be managed here, and never your own account */
async function getManageableStaff(id: string, actingStaffId: string) {
  if (!isValidObjectId(id)) throw new AppError(400, "Invalid staff id");
  if (id === actingStaffId) throw new AppError(400, "You cannot change your own account");
  const staff = await UserModel.findById(id);
  if (!staff) throw new AppError(404, "Staff member not found");
  if (staff.role !== "receptionist") {
    throw new AppError(403, "Only receptionist accounts can be changed here");
  }
  return staff;
}

/** Activate / deactivate a receptionist. Deactivating also ends their sessions. */
export async function setStaffActive(id: string, isActive: boolean, actingStaffId: string) {
  const staff = await getManageableStaff(id, actingStaffId);
  staff.isActive = isActive;
  await staff.save();
  if (!isActive) await revokeSessions(id);
  return { id: staff._id, name: staff.name, email: staff.email, role: staff.role, isActive };
}

/** Permanently delete a receptionist account from the database */
export async function deleteStaff(id: string, actingStaffId: string) {
  const staff = await getManageableStaff(id, actingStaffId);
  await UserModel.deleteOne({ _id: staff._id });
  await revokeSessions(id);
}

/** Change a receptionist's name and email */
export async function updateStaff(id: string, data: UpdateStaffBody, actingStaffId: string) {
  const staff = await getManageableStaff(id, actingStaffId);
  const taken = await UserModel.exists({ email: data.email, _id: { $ne: staff._id } });
  if (taken) throw new AppError(409, "Email already in use");

  staff.name = data.name;
  staff.email = data.email;
  try {
    await staff.save();
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new AppError(409, "Email already in use");
    throw err;
  }
  return {
    id: staff._id,
    name: staff.name,
    email: staff.email,
    role: staff.role,
    isActive: staff.isActive,
  };
}

/** Set a new password for a receptionist and sign them out everywhere */
export async function resetStaffPassword(id: string, password: string, actingStaffId: string) {
  const staff = await getManageableStaff(id, actingStaffId);
  staff.password = await argon2.hash(password);
  await staff.save();
  await revokeSessions(id);
}
