import { Router } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import { requireRole } from "../middlewares/requireRole";
import { validate } from "../middlewares/validate";
import { updateSettingsSchema } from "../validators/settings.validator";
import * as settingsController from "../controllers/settings.controller";

const router = Router();

router.use(requireAuth);
router.get("/", requireRole("admin", "receptionist"), settingsController.get);
router.put("/", requireRole("admin"), validate(updateSettingsSchema), settingsController.update);

export default router;
