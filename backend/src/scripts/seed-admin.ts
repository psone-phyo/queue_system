/**
 * Seed script: creates the first admin account.
 * Run once with:  npx tsx src/scripts/seed-admin.ts
 *
 * Uses env vars from .env — make sure JWT secrets are set before running.
 */
import "dotenv/config";
import mongoose from "mongoose";
import argon2 from "argon2";
import { env } from "../config/env";
import { UserModel } from "../models/user.model";

// Dev defaults. In production you MUST pass ADMIN_EMAIL and ADMIN_PASSWORD, e.g.
//   docker compose exec -e ADMIN_EMAIL=you@x.com -e ADMIN_PASSWORD='...' backend \
//     node dist/scripts/seed-admin.js
const usingDefaultPassword = !process.env.ADMIN_PASSWORD;
const DEFAULT_ADMIN = {
  name: process.env.ADMIN_NAME || "Admin",
  email: (process.env.ADMIN_EMAIL || "admin@clinic.local").trim().toLowerCase(),
  password: process.env.ADMIN_PASSWORD || "Admin@1234!",
  role: "admin" as const,
};

if (env.NODE_ENV === "production" && usingDefaultPassword) {
  console.error("Refusing to seed with the default password in production. Set ADMIN_PASSWORD.");
  process.exit(1);
}
if (DEFAULT_ADMIN.password.length < 8) {
  console.error("ADMIN_PASSWORD must be at least 8 characters.");
  process.exit(1);
}

async function seed() {
  await mongoose.connect(env.MONGO_URI);
  console.log("Connected to MongoDB");

  const existing = await UserModel.findOne({ email: DEFAULT_ADMIN.email });

  if (existing) {
    console.log(`Admin already exists: ${DEFAULT_ADMIN.email} — skipping.`);
    await mongoose.disconnect();
    return;
  }

  // Hash the password with argon2 (same algorithm the login service uses)
  const passwordHash = await argon2.hash(DEFAULT_ADMIN.password);

  await UserModel.create({
    name: DEFAULT_ADMIN.name,
    email: DEFAULT_ADMIN.email,
    password: passwordHash,
    role: DEFAULT_ADMIN.role,
    isActive: true,
  });

  console.log("✅ Admin account created");
  console.log(`   Email   : ${DEFAULT_ADMIN.email}`);
  if (usingDefaultPassword) {
    console.log(`   Password: ${DEFAULT_ADMIN.password}`);
    console.log("   ⚠️  Default password — change it immediately.");
  }

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
