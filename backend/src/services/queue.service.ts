import { Types } from "mongoose";
import { TicketModel } from "../models/ticket.model";
import { RoomModel } from "../models/room.model";
import { redis } from "../config/redis";
import { AppError } from "../utils/appError";
import { getIO } from "../config/socket";
import crypto from "crypto";
import { getAutoMissMinutes } from "./settings.service";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getTodayDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Emit socket events safely — no-op when socket is not yet initialized (e.g. tests) */
function emit(rooms: string[], event: string, data: unknown) {
  try {
    const io = getIO();
    rooms.forEach((r) => io.to(r).emit(event, data));
  } catch {
    // Socket not initialized — skip
  }
}

// ─── Exports ──────────────────────────────────────────────────────────────────

const pauseKey = () => `queue:paused:${getTodayDate()}`;

/** Whether new tickets are blocked today. The key is date-scoped, so a pause resets itself tomorrow. */
export async function isQueuePaused(): Promise<boolean> {
  return (await redis.get(pauseKey())) === "1";
}

/** PATCH /api/queue/pause — pause or resume new sign-ups (public + walk-in) */
export async function setQueuePaused(paused: boolean) {
  if (paused) await redis.set(pauseKey(), "1", "EX", 2 * 24 * 60 * 60);
  else await redis.del(pauseKey());
  emit(["dashboard", "display"], "queue:updated", {});
  return { paused };
}

/** GET /api/queue — today's ticket list, optionally filtered by status (Q23) */
export async function getQueue(status?: string) {
  await sweepNoShows().catch(() => undefined);
  const filter: Record<string, unknown> = { queueDate: getTodayDate() };
  if (status) filter.status = status;
  return TicketModel.find(filter).sort({ number: 1 }).populate("roomId", "name").lean();
}

/**
 * callNext — atomically picks the next waiting ticket using a Redis lock
 * so two receptionists clicking at the same time never call the same patient (Q24).
 */
export async function callNext(staffId: string) {
  const LOCK = "queue:call:lock";
  const lockToken = crypto.randomUUID();
  const locked = await redis.set(LOCK, lockToken, "EX", 30, "NX");
  if (!locked) {
    throw new AppError(409, "Another receptionist is calling right now — try again in a moment");
  }

  try {
    const ticket = await TicketModel.findOne({
      queueDate: getTodayDate(),
      status: "waiting",
    }).sort({ number: 1 });

    if (!ticket) throw new AppError(404, "No waiting patients");

    ticket.status = "serving";
    ticket.calledAt = new Date();
    ticket.handledBy = new Types.ObjectId(staffId) as any;
    await ticket.save();

    emit(["display"], "ticket:called", {
      ticketId: ticket._id,
      displayNumber: ticket.displayNumber,
      number: ticket.number,
    });
    emit(["dashboard"], "queue:updated", {});
    emit([`patient:${ticket.token}`], "ticket:status", {
      status: "serving",
      displayNumber: ticket.displayNumber,
    });

    return ticket;
  } finally {
    await redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      LOCK,
      lockToken,
    );
  }
}

/** PATCH /:id/room — assign a room to a serving ticket (Q25) */
export async function assignRoom(ticketId: string, roomId: string, staffId: string) {
  const ticket = await TicketModel.findById(ticketId);
  if (!ticket) throw new AppError(404, "Ticket not found");
  if (ticket.status !== "serving")
    throw new AppError(400, "Can only assign a room to a serving ticket");

  const room = await RoomModel.findById(roomId);
  if (!room || !room.isActive) throw new AppError(404, "Room not found or inactive");

  // Free the room if it is still held by a ticket from a previous day (never completed)
  if (room.currentTicketId && !room.currentTicketId.equals(ticket._id)) {
    const holder = await TicketModel.findById(room.currentTicketId)
      .select("queueDate status")
      .lean();
    if (!holder || holder.queueDate !== getTodayDate() || holder.status !== "serving") {
      await RoomModel.updateOne(
        { _id: room._id, currentTicketId: room.currentTicketId },
        { currentTicketId: null },
      );
    }
  }

  // Prevent double-booking the same room (Q25)
  const claimed = await RoomModel.findOneAndUpdate(
    {
      _id: room._id,
      isActive: true,
      $or: [{ currentTicketId: null }, { currentTicketId: ticket._id }],
    },
    { currentTicketId: ticket._id },
    { returnDocument: "after" },
  );
  if (!claimed) throw new AppError(409, "Room is already occupied by another patient");

  const previousRoomId = ticket.roomId;

  ticket.roomId = new Types.ObjectId(roomId) as any;
  ticket.handledBy = new Types.ObjectId(staffId) as any;
  try {
    await ticket.save();
  } catch (err) {
    if (!previousRoomId || !previousRoomId.equals(room._id)) {
      await RoomModel.findOneAndUpdate(
        { _id: room._id, currentTicketId: ticket._id },
        { currentTicketId: null },
      );
    }
    throw err;
  }
  if (previousRoomId && !previousRoomId.equals(room._id)) {
    await RoomModel.findOneAndUpdate(
      { _id: previousRoomId, currentTicketId: ticket._id },
      { currentTicketId: null },
    );
  }

  emit([`patient:${ticket.token}`], "ticket:room", { roomName: room.name });
  emit(["display", "dashboard"], "queue:updated", {});

  return TicketModel.findById(ticket._id).populate("roomId", "name").lean();
}

/** PATCH /:id/missed — mark a ticket missed (Q26) */
export async function markMissed(ticketId: string, staffId: string) {
  const ticket = await TicketModel.findById(ticketId);
  if (!ticket) throw new AppError(404, "Ticket not found");
  if (!["waiting", "serving"].includes(ticket.status)) {
    throw new AppError(400, "Ticket cannot be marked as missed in its current state");
  }
  if (ticket.checkedInAt) {
    throw new AppError(400, "Patient already checked in — check them out instead");
  }

  if (ticket.roomId) {
    await RoomModel.findByIdAndUpdate(ticket.roomId, { currentTicketId: null });
  }

  ticket.status = "missed";
  ticket.missedAt = new Date();
  ticket.handledBy = new Types.ObjectId(staffId) as any;
  await ticket.save();

  emit(["display"], "ticket:missed", { ticketId: ticket._id, displayNumber: ticket.displayNumber });
  emit(["dashboard"], "queue:updated", {});
  emit([`patient:${ticket.token}`], "ticket:status", { status: "missed" });

  return ticket;
}

/** PATCH /:id/completed — mark a ticket completed and free the room (Q27) */
export async function markCompleted(ticketId: string, staffId: string) {
  const ticket = await TicketModel.findById(ticketId);
  if (!ticket) throw new AppError(404, "Ticket not found");
  if (ticket.status !== "serving") {
    throw new AppError(400, "Can only complete a ticket that is currently serving");
  }
  if (!ticket.checkedInAt) {
    throw new AppError(400, "Check the patient in before checking them out");
  }

  if (ticket.roomId) {
    await RoomModel.findByIdAndUpdate(ticket.roomId, { currentTicketId: null });
  }

  ticket.status = "completed";
  ticket.completedAt = new Date();
  ticket.handledBy = new Types.ObjectId(staffId) as any;
  await ticket.save();

  emit(["display"], "ticket:completed", {
    ticketId: ticket._id,
    displayNumber: ticket.displayNumber,
  });
  emit(["dashboard"], "queue:updated", {});
  emit([`patient:${ticket.token}`], "ticket:status", { status: "completed" });

  return ticket;
}

/** PATCH /:id/remove — skip / remove a ticket from the queue (Q28) */
export async function removeTicket(ticketId: string, staffId: string) {
  const ticket = await TicketModel.findById(ticketId);
  if (!ticket) throw new AppError(404, "Ticket not found");
  if (["completed", "removed"].includes(ticket.status)) {
    throw new AppError(400, "Ticket is already finalized");
  }

  if (ticket.roomId) {
    await RoomModel.findByIdAndUpdate(ticket.roomId, { currentTicketId: null });
  }

  ticket.status = "removed";
  ticket.handledBy = new Types.ObjectId(staffId) as any;
  await ticket.save();

  emit(["dashboard"], "queue:updated", {});
  emit([`patient:${ticket.token}`], "ticket:status", { status: "removed" });

  return ticket;
}

/** GET /api/queue/display — public display screen data (Q19–Q21) */
// The display is public: never expose patient names or restore tokens
const PUBLIC_FIELDS = "queueDate number displayNumber status roomId calledAt missedAt";

export async function getDisplay() {
  await sweepNoShows().catch(() => undefined);
  const date = getTodayDate();
  const [serving, upcoming, missed] = await Promise.all([
    TicketModel.find({ queueDate: date, status: "serving" })
      .select(PUBLIC_FIELDS)
      .populate("roomId", "name")
      .sort({ calledAt: -1 })
      .lean(),
    TicketModel.find({ queueDate: date, status: "waiting" })
      .select(PUBLIC_FIELDS)
      .sort({ number: 1 })
      .limit(50)
      .lean(),
    TicketModel.find({ queueDate: date, status: "missed" })
      .select(PUBLIC_FIELDS)
      .sort({ missedAt: -1 })
      .limit(10)
      .lean(),
  ]);
  return { serving, upcoming, missed };
}

/** PATCH /:id/check-in — patient has arrived at the assigned room */
export async function checkIn(ticketId: string, staffId: string) {
  const updated = await TicketModel.findOneAndUpdate(
    { _id: ticketId, status: "serving", roomId: { $ne: null }, checkedInAt: null },
    { checkedInAt: new Date(), handledBy: new Types.ObjectId(staffId) },
    { returnDocument: "after" },
  );

  if (!updated) {
    // Work out why, so the receptionist gets a useful message
    const ticket = await TicketModel.findById(ticketId);
    if (!ticket) throw new AppError(404, "Ticket not found");
    if (ticket.status !== "serving") {
      throw new AppError(400, "Only a patient who is being served can be checked in");
    }
    if (!ticket.roomId) throw new AppError(400, "Assign a room before checking the patient in");
    return ticket; // already checked in — idempotent
  }

  emit(["dashboard"], "queue:updated", {});
  emit([`patient:${updated.token}`], "ticket:status", { status: "serving", checkedIn: true });
  return updated;
}

/** PATCH /:id/recall — call a missed patient again (they return to "serving") */
export async function recallMissed(ticketId: string, staffId: string) {
  const ticket = await TicketModel.findOneAndUpdate(
    { _id: ticketId, status: "missed", queueDate: getTodayDate() },
    {
      status: "serving",
      calledAt: new Date(),
      missedAt: null,
      checkedInAt: null,
      roomId: null,
      handledBy: new Types.ObjectId(staffId),
    },
    { returnDocument: "after" },
  );
  if (!ticket) {
    const existing = await TicketModel.findById(ticketId);
    if (!existing) throw new AppError(404, "Ticket not found");
    throw new AppError(400, "Only a missed ticket from today can be called again");
  }

  emit(["display"], "ticket:called", {
    ticketId: ticket._id,
    displayNumber: ticket.displayNumber,
    number: ticket.number,
  });
  emit(["dashboard"], "queue:updated", {});
  emit([`patient:${ticket.token}`], "ticket:status", {
    status: "serving",
    displayNumber: ticket.displayNumber,
  });
  return ticket;
}

/**
 * sweepNoShows — marks called patients who never checked in as missed once the
 * admin-configured time has passed. Safe to run from several places/instances:
 *  - a short Redis lock keeps concurrent sweeps from doing the same work, and
 *  - every update is conditional, so a ticket that was checked in or handled in the
 *    meantime is never touched.
 */
export async function sweepNoShows(now = new Date()): Promise<number> {
  const minutes = await getAutoMissMinutes();
  if (minutes <= 0) return 0;

  const LOCK = "queue:sweep:lock";
  const lockToken = crypto.randomUUID();
  const locked = await redis.set(LOCK, lockToken, "EX", 20, "NX");
  if (!locked) return 0;

  try {
    const cutoff = new Date(now.getTime() - minutes * 60_000);
    const stale = await TicketModel.find({
      status: "serving",
      checkedInAt: null,
      calledAt: { $ne: null, $lte: cutoff },
    }).select("_id");

    let missed = 0;
    for (const { _id } of stale) {
      const ticket = await TicketModel.findOneAndUpdate(
        { _id, status: "serving", checkedInAt: null, calledAt: { $lte: cutoff } },
        { status: "missed", missedAt: now },
        { returnDocument: "after" },
      );
      if (!ticket) continue;
      missed++;
      if (ticket.roomId) {
        await RoomModel.updateOne(
          { _id: ticket.roomId, currentTicketId: ticket._id },
          { currentTicketId: null },
        );
      }
      emit(["display"], "ticket:missed", {
        ticketId: ticket._id,
        displayNumber: ticket.displayNumber,
      });
      emit([`patient:${ticket.token}`], "ticket:status", { status: "missed" });
    }
    if (missed) emit(["dashboard", "display"], "queue:updated", {});
    return missed;
  } finally {
    await redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      LOCK,
      lockToken,
    );
  }
}
