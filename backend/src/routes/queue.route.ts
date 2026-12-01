import { Router } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import { requireRole } from "../middlewares/requireRole";
import * as queueController from "../controllers/queue.controller";
import { validate } from "../middlewares/validate";
import { queueQuerySchema } from "../validators/queue.validator";

const router = Router();

// GET /api/queue/display — public, used by the display screen (backlog 3.x)
router.get("/display", queueController.getDisplay);

// GET /api/queue/state — public, lets the join page know if sign-ups are paused
router.get("/state", queueController.getState);

// PATCH /api/queue/pause — staff pause/resume new sign-ups
router.patch(
  "/pause",
  requireAuth,
  requireRole("admin", "receptionist"),
  queueController.setPaused,
);

// GET /api/queue — today's full ticket list for staff (Q23)
router.get("/", requireAuth, validate(queueQuerySchema, "query"), queueController.getQueue);

// POST /api/queue/next — call next patient (Q24)
router.post("/next", requireAuth, requireRole("admin", "receptionist"), queueController.callNext);

export default router;
