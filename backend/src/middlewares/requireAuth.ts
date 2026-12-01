import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { AppError } from "../utils/appError";
import { Role } from "../constants/roles";
import { UserModel } from "../models/user.model";

// Shape of the payload we sign into every access token
interface AccessTokenPayload {
  sub: string; // staff MongoDB _id
  role: Role;
  name: string;
}

/**
 * requireAuth
 * Reads the Authorization: Bearer <token> header, verifies it with the
 * access-token secret, and attaches the decoded payload to req.staff.
 * Routes protected by this middleware MUST have a valid, unexpired token.
 *
 * The token alone is not enough: the account must still exist and be active, so
 * deactivating or deleting a staff member locks them out immediately instead of
 * after their access token expires.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  // Header must look like "Bearer <token>"
  if (!authHeader?.startsWith("Bearer ")) {
    return next(new AppError(401, "No access token provided"));
  }

  const token = authHeader.slice(7); // strip "Bearer "

  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;

    const stillValid = await UserModel.exists({ _id: payload.sub, isActive: true });
    if (!stillValid) return next(new AppError(401, "Account is deactivated or no longer exists"));

    // Attach to req so downstream controllers can read req.staff without DB hits
    req.staff = {
      id: payload.sub,
      role: payload.role,
      name: payload.name,
    };

    next();
  } catch (err) {
    // jwt.verify throws JsonWebTokenError / TokenExpiredError
    return next(new AppError(401, "Invalid or expired access token"));
  }
}
