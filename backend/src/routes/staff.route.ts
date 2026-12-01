import { Router } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import { requireRole } from "../middlewares/requireRole";
import { validate } from "../middlewares/validate";
import {
  createStaffSchema,
  resetStaffPasswordSchema,
  setStaffActiveSchema,
  updateStaffSchema,
} from "../validators/staff.validator";
import * as staffController from "../controllers/staff.controller";

const router = Router();

// All staff-management routes require admin role
router.use(requireAuth, requireRole("admin"));

router.get("/", staffController.list); // list all staff
router.post("/", validate(createStaffSchema), staffController.create); // Q31
router.patch("/:id/active", validate(setStaffActiveSchema), staffController.setActive); // deactivate / activate
router.patch("/:id", validate(updateStaffSchema), staffController.update); // name + email
router.patch("/:id/password", validate(resetStaffPasswordSchema), staffController.resetPassword); // new password
router.delete("/:id", staffController.remove); // permanent delete

export default router;
