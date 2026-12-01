import request from "supertest";
import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it, vi } from "vitest";

const redisMock = vi.hoisted(() => ({
  counter: 0,
  incr: vi.fn(async () => ++redisMock.counter),
  expire: vi.fn(async () => 1),
  store: new Map<string, string>(),
  get: vi.fn(async (k: string) => redisMock.store.get(k) ?? null),
  set: vi.fn(async (k: string, v: string) => {
    redisMock.store.set(k, v);
    return "OK";
  }),
  scan: vi.fn(async () => ["0", []]),
  eval: vi.fn(async () => 1),
  del: vi.fn(async (k: string) => {
    redisMock.store.delete(k);
    return 1;
  }),
}));

vi.mock("../src/config/redis", () => ({ redis: redisMock }));

import app from "../src/app";
import { env } from "../src/config/env";
import { TicketModel } from "../src/models/ticket.model";
import { RoomModel } from "../src/models/room.model";
import { sweepNoShows } from "../src/services/queue.service";
import { UserModel } from "../src/models/user.model";

function tokenFor(role: "admin" | "receptionist" = "receptionist") {
  return jwt.sign(
    { sub: "507f1f77bcf86cd799439011", role, name: "Test Staff" },
    env.JWT_ACCESS_SECRET,
  );
}

function authHeader(role: "admin" | "receptionist" = "receptionist") {
  return `Bearer ${tokenFor(role)}`;
}

describe("ticket APIs", () => {
  beforeEach(() => {
    redisMock.counter = 0;
    redisMock.store.clear();
    vi.clearAllMocks();
  });

  it("creates a patient ticket, sets a private restore cookie, and restores status", async () => {
    const joined = await request(app).post("/api/tickets").send({ name: "  Alex Patient  " });

    expect(joined.status).toBe(201);
    expect(joined.body.ticket).toMatchObject({
      name: "Alex Patient",
      source: "qr",
      number: 1,
      displayNumber: "A001",
      status: "waiting",
    });
    expect(joined.body.ticket).not.toHaveProperty("token");
    const cookie = joined.headers["set-cookie"]?.[0];
    expect(cookie).toContain("queue_ticket=");
    expect(cookie).toContain("HttpOnly");

    const restored = await request(app).get("/api/tickets/my").set("Cookie", cookie);
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ ahead: 0, estimatedWaitMinutes: 0 });
    expect(restored.body.ticket.name).toBe("Alex Patient");
    expect(restored.body.ticket).not.toHaveProperty("token");
    expect(await TicketModel.countDocuments()).toBe(1);
  });

  it("validates patient names and reports a missing restore ticket", async () => {
    expect((await request(app).post("/api/tickets").send({ name: " " })).status).toBe(400);
    expect((await request(app).get("/api/tickets/my")).status).toBe(404);
  });

  it("allows authenticated staff to add walk-ins without setting a patient cookie", async () => {
    const response = await request(app)
      .post("/api/tickets")
      .set("Authorization", authHeader())
      .send({ name: "Walk In" });
    expect(response.status).toBe(201);
    expect(response.body.ticket.source).toBe("walk-in");
    expect(response.body.token).toBeTruthy();
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(
      (await request(app).post("/api/tickets").send({ name: "Unauthorized Walk In" })).status,
    ).toBe(201);
  });
});

describe("queue APIs", () => {
  beforeEach(() => {
    redisMock.counter = 0;
    redisMock.store.clear();
    vi.clearAllMocks();
  });

  it("protects staff queue listing and validates status filters", async () => {
    expect((await request(app).get("/api/queue")).status).toBe(401);
    expect(
      (
        await request(app)
          .get("/api/queue")
          .set("Authorization", authHeader())
          .query({ status: "unknown" })
      ).status,
    ).toBe(400);
    await request(app).post("/api/tickets").send({ name: "Queue Patient" });
    const listed = await request(app)
      .get("/api/queue")
      .set("Authorization", authHeader())
      .query({ status: "waiting" });
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
  });

  it("calls a patient, assigns a room, completes the ticket, and frees the room", async () => {
    await request(app).post("/api/tickets").send({ name: "Queue Patient" });
    const room = await RoomModel.create({ name: "Room A", isActive: true });

    const called = await request(app).post("/api/queue/next").set("Authorization", authHeader());
    expect(called.status).toBe(200);
    expect(called.body.status).toBe("serving");

    const assigned = await request(app)
      .patch(`/api/tickets/${called.body._id}/room`)
      .set("Authorization", authHeader())
      .send({ roomId: room.id });
    expect(assigned.status).toBe(200);
    expect(assigned.body.roomId.name).toBe("Room A");
    expect((await RoomModel.findById(room.id))?.currentTicketId?.toString()).toBe(called.body._id);

    // cannot check out before checking in
    expect(
      (
        await request(app)
          .patch(`/api/tickets/${called.body._id}/completed`)
          .set("Authorization", authHeader())
      ).status,
    ).toBe(400);
    const checkedIn = await request(app)
      .patch(`/api/tickets/${called.body._id}/check-in`)
      .set("Authorization", authHeader());
    expect(checkedIn.status).toBe(200);
    expect(checkedIn.body.checkedInAt).toBeTruthy();
    // once checked in, the patient can no longer be marked missed
    expect(
      (
        await request(app)
          .patch(`/api/tickets/${called.body._id}/missed`)
          .set("Authorization", authHeader())
      ).status,
    ).toBe(400);

    const completed = await request(app)
      .patch(`/api/tickets/${called.body._id}/completed`)
      .set("Authorization", authHeader());
    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe("completed");
    expect((await RoomModel.findById(room.id))?.currentTicketId).toBeNull();
  });

  it("supports missed and removed transitions and exposes public display data", async () => {
    await request(app).post("/api/tickets").send({ name: "Missed Patient" });
    const called = await request(app).post("/api/queue/next").set("Authorization", authHeader());
    expect(
      (
        await request(app)
          .patch(`/api/tickets/${called.body._id}/missed`)
          .set("Authorization", authHeader())
      ).body.status,
    ).toBe("missed");

    await request(app).post("/api/tickets").send({ name: "Skipped Patient" });
    const queue = await request(app)
      .get("/api/queue")
      .set("Authorization", authHeader())
      .query({ status: "waiting" });
    const removed = await request(app)
      .patch(`/api/tickets/${queue.body[0]._id}/remove`)
      .set("Authorization", authHeader());
    expect(removed.body.status).toBe("removed");

    const display = await request(app).get("/api/queue/display");
    expect(display.status).toBe(200);
    expect(display.body.missed).toHaveLength(1);
  });
});

describe("staff, stats, and QR APIs", () => {
  it("restricts staff management to admins and creates receptionists with hashed passwords", async () => {
    expect((await request(app).get("/api/staff").set("Authorization", authHeader())).status).toBe(
      403,
    );
    const created = await request(app)
      .post("/api/staff")
      .set("Authorization", authHeader("admin"))
      .send({
        name: "Front Desk",
        email: "FRONT@example.com",
        password: "a-strong-password",
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ email: "front@example.com", role: "receptionist" });
    expect(created.body).not.toHaveProperty("password");
    const stored = await UserModel.findOne({ email: "front@example.com" }).select("+password");
    expect(stored?.password).not.toBe("a-strong-password");

    const duplicate = await request(app)
      .post("/api/staff")
      .set("Authorization", authHeader("admin"))
      .send({
        name: "Duplicate",
        email: "front@example.com",
        password: "a-strong-password",
      });
    expect(duplicate.status).toBe(409);
  });

  it("exposes public QR URL and protects admin statistics", async () => {
    expect((await request(app).get("/api/qr")).body.url).toBe(`${env.CLIENT_URL}/join`);
    expect((await request(app).get("/api/stats").set("Authorization", authHeader())).status).toBe(
      403,
    );
    const adminStats = await request(app)
      .get("/api/stats")
      .set("Authorization", authHeader("admin"));
    expect(adminStats.status).toBe(200);
    expect(adminStats.body).toMatchObject({ total: 0, waiting: 0, completed: 0 });
  });
});

describe("pause queue", () => {
  it("blocks public and walk-in joins while paused, and allows them after resume", async () => {
    redisMock.store.clear();
    expect((await request(app).patch("/api/queue/pause").send({ paused: true })).status).toBe(401);
    expect(
      (
        await request(app)
          .patch("/api/queue/pause")
          .set("Authorization", authHeader())
          .send({ paused: true })
      ).body,
    ).toEqual({ paused: true });
    expect((await request(app).get("/api/queue/state")).body).toEqual({ paused: true });
    expect((await request(app).post("/api/tickets").send({ name: "Public" })).status).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/tickets")
          .set("Authorization", authHeader())
          .send({ name: "Walk" })
      ).status,
    ).toBe(403);
    await request(app)
      .patch("/api/queue/pause")
      .set("Authorization", authHeader())
      .send({ paused: false });
    expect((await request(app).post("/api/tickets").send({ name: "Public" })).status).toBe(201);
  });
});

describe("check-in, auto-missed and recall", () => {
  beforeEach(() => {
    redisMock.counter = 0;
    redisMock.store.clear();
    vi.clearAllMocks();
  });

  async function callOne() {
    await request(app).post("/api/tickets").send({ name: "Patient" });
    const called = await request(app).post("/api/queue/next").set("Authorization", authHeader());
    return called.body._id as string;
  }

  it("requires a room before check-in", async () => {
    const id = await callOne();
    const res = await request(app)
      .patch(`/api/tickets/${id}/check-in`)
      .set("Authorization", authHeader());
    expect(res.status).toBe(400);
  });

  it("auto-marks un-checked-in patients as missed after the configured time and frees the room", async () => {
    const id = await callOne();
    const room = await RoomModel.create({ name: "Room A", isActive: true });
    await request(app)
      .patch(`/api/tickets/${id}/room`)
      .set("Authorization", authHeader())
      .send({ roomId: room.id });

    // admin sets 5 minutes; receptionists cannot change it
    expect(
      (
        await request(app)
          .put("/api/settings")
          .set("Authorization", authHeader())
          .send({ autoMissMinutes: 5 })
      ).status,
    ).toBe(403);
    const set = await request(app)
      .put("/api/settings")
      .set("Authorization", authHeader("admin"))
      .send({ autoMissMinutes: 5 });
    expect(set.body).toMatchObject({ autoMissMinutes: 5 });

    // not yet due
    expect(await sweepNoShows(new Date(Date.now() + 4 * 60_000))).toBe(0);
    expect((await TicketModel.findById(id))?.status).toBe("serving");

    // due
    expect(await sweepNoShows(new Date(Date.now() + 6 * 60_000))).toBe(1);
    expect((await TicketModel.findById(id))?.status).toBe("missed");
    expect((await RoomModel.findById(room.id))?.currentTicketId).toBeNull();
  });

  it("never auto-misses a checked-in patient, and 0 disables auto-missed", async () => {
    const id = await callOne();
    const room = await RoomModel.create({ name: "Room A", isActive: true });
    await request(app)
      .patch(`/api/tickets/${id}/room`)
      .set("Authorization", authHeader())
      .send({ roomId: room.id });
    await request(app).patch(`/api/tickets/${id}/check-in`).set("Authorization", authHeader());
    await request(app)
      .put("/api/settings")
      .set("Authorization", authHeader("admin"))
      .send({ autoMissMinutes: 1 });
    expect(await sweepNoShows(new Date(Date.now() + 60 * 60_000))).toBe(0);

    const id2 = await callOne();
    await request(app)
      .put("/api/settings")
      .set("Authorization", authHeader("admin"))
      .send({ autoMissMinutes: 0 });
    expect(await sweepNoShows(new Date(Date.now() + 60 * 60_000))).toBe(0);
    expect((await TicketModel.findById(id2))?.status).toBe("serving");
  });

  it("lets a missed patient be called again", async () => {
    const id = await callOne();
    await request(app).patch(`/api/tickets/${id}/missed`).set("Authorization", authHeader());
    const recalled = await request(app)
      .patch(`/api/tickets/${id}/recall`)
      .set("Authorization", authHeader());
    expect(recalled.status).toBe(200);
    expect(recalled.body).toMatchObject({ status: "serving", checkedInAt: null, roomId: null });
    // only missed tickets can be recalled
    expect(
      (await request(app).patch(`/api/tickets/${id}/recall`).set("Authorization", authHeader()))
        .status,
    ).toBe(400);
  });
});

describe("estimated wait setting", () => {
  it("uses the admin-configured minutes per patient", async () => {
    redisMock.counter = 0;
    await request(app).post("/api/tickets").send({ name: "First" });
    const agent = request.agent(app);
    await agent.post("/api/tickets").send({ name: "Second" });
    await request(app)
      .put("/api/settings")
      .set("Authorization", authHeader("admin"))
      .send({ avgServiceMinutes: 15 });
    const mine = await agent.get("/api/tickets/my");
    expect(mine.body.ahead).toBe(1);
    expect(mine.body.estimatedWaitMinutes).toBe(15);
  });
});

describe("managing staff accounts", () => {
  async function createReceptionist(email = "rec@example.com") {
    const res = await request(app)
      .post("/api/staff")
      .set("Authorization", authHeader("admin"))
      .send({ name: "Rec", email, password: "a-strong-password" });
    return res.body.id as string;
  }

  it("deactivating locks the receptionist out immediately; reactivating restores access", async () => {
    const id = await createReceptionist();
    const token = jwt.sign({ sub: id, role: "receptionist", name: "Rec" }, env.JWT_ACCESS_SECRET);
    const asRec = () => request(app).get("/api/queue").set("Authorization", `Bearer ${token}`);
    expect((await asRec()).status).toBe(200);

    const off = await request(app)
      .patch(`/api/staff/${id}/active`)
      .set("Authorization", authHeader("admin"))
      .send({ isActive: false });
    expect(off.status).toBe(200);
    expect(off.body.isActive).toBe(false);
    expect((await asRec()).status).toBe(401);

    await request(app)
      .patch(`/api/staff/${id}/active`)
      .set("Authorization", authHeader("admin"))
      .send({ isActive: true });
    expect((await asRec()).status).toBe(200);
  });

  it("permanently deletes a receptionist and blocks their token", async () => {
    const id = await createReceptionist();
    const token = jwt.sign({ sub: id, role: "receptionist", name: "Rec" }, env.JWT_ACCESS_SECRET);
    const del = await request(app)
      .delete(`/api/staff/${id}`)
      .set("Authorization", authHeader("admin"));
    expect(del.status).toBe(204);
    expect(await UserModel.findById(id)).toBeNull();
    expect(
      (await request(app).get("/api/queue").set("Authorization", `Bearer ${token}`)).status,
    ).toBe(401);
  });

  it("protects admins and the acting account, and is admin-only", async () => {
    const id = await createReceptionist();
    // receptionists cannot manage staff
    expect(
      (await request(app).delete(`/api/staff/${id}`).set("Authorization", authHeader())).status,
    ).toBe(403);
    // cannot touch yourself
    expect(
      (
        await request(app)
          .delete("/api/staff/507f1f77bcf86cd799439011")
          .set("Authorization", authHeader("admin"))
      ).status,
    ).toBe(400);
    // cannot touch another admin
    const other = await UserModel.create({
      name: "Other Admin",
      email: "other@example.com",
      password: "x",
      role: "admin",
    });
    expect(
      (
        await request(app)
          .patch(`/api/staff/${other.id}/active`)
          .set("Authorization", authHeader("admin"))
          .send({ isActive: false })
      ).status,
    ).toBe(403);
    expect(
      (await request(app).delete("/api/staff/not-an-id").set("Authorization", authHeader("admin")))
        .status,
    ).toBe(400);
  });
});

describe("editing staff accounts", () => {
  it("changes name/email and resets the password separately", async () => {
    const created = await request(app)
      .post("/api/staff")
      .set("Authorization", authHeader("admin"))
      .send({ name: "Rec", email: "rec@example.com", password: "old-password-1" });
    const id = created.body.id as string;
    await request(app)
      .post("/api/staff")
      .set("Authorization", authHeader("admin"))
      .send({ name: "Other", email: "taken@example.com", password: "old-password-1" });

    const edited = await request(app)
      .patch(`/api/staff/${id}`)
      .set("Authorization", authHeader("admin"))
      .send({ name: "New Name", email: "NEW@example.com" });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ name: "New Name", email: "new@example.com" });
    expect(
      (
        await request(app)
          .patch(`/api/staff/${id}`)
          .set("Authorization", authHeader("admin"))
          .send({ name: "New Name", email: "taken@example.com" })
      ).status,
    ).toBe(409);

    const before = (await UserModel.findById(id).select("+password"))?.password;
    expect(
      (
        await request(app)
          .patch(`/api/staff/${id}/password`)
          .set("Authorization", authHeader("admin"))
          .send({ password: "short" })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(`/api/staff/${id}/password`)
          .set("Authorization", authHeader("admin"))
          .send({ password: "brand-new-password" })
      ).status,
    ).toBe(204);
    const after = (await UserModel.findById(id).select("+password"))?.password;
    expect(after).not.toBe(before);
    expect(after).not.toBe("brand-new-password");
    // receptionists cannot do it
    expect(
      (
        await request(app)
          .patch(`/api/staff/${id}/password`)
          .set("Authorization", authHeader())
          .send({ password: "brand-new-password" })
      ).status,
    ).toBe(403);
  });
});

describe("daily reset and privacy", () => {
  beforeEach(() => {
    redisMock.counter = 0;
    redisMock.store.clear();
    vi.clearAllMocks();
  });

  async function yesterdayTicket(status: "waiting" | "serving" = "waiting") {
    return TicketModel.create({
      queueDate: "2000-01-01",
      number: 1,
      displayNumber: "A001",
      name: "Yesterday",
      source: "qr",
      token: "old-token",
      status,
    });
  }

  it("ignores a ticket from a previous day so the patient can join again", async () => {
    await yesterdayTicket();
    const mine = await request(app).get("/api/tickets/my").set("Cookie", "queue_ticket=old-token");
    expect(mine.status).toBe(404);

    // the old cookie must not restore the stale ticket on join
    const joined = await request(app)
      .post("/api/tickets")
      .set("Cookie", "queue_ticket=old-token")
      .send({ name: "Today" });
    expect(joined.status).toBe(201);
    expect(joined.body.ticket).toMatchObject({ name: "Today", displayNumber: "A001" });
  });

  it("frees a room still held by a ticket from a previous day", async () => {
    const old = await yesterdayTicket("serving");
    const room = await RoomModel.create({
      name: "Room A",
      isActive: true,
      currentTicketId: old._id,
    });
    await request(app).post("/api/tickets").send({ name: "Today" });
    const called = await request(app).post("/api/queue/next").set("Authorization", authHeader());
    const assigned = await request(app)
      .patch(`/api/tickets/${called.body._id}/room`)
      .set("Authorization", authHeader())
      .send({ roomId: room.id });
    expect(assigned.status).toBe(200);
    expect((await RoomModel.findById(room.id))?.currentTicketId?.toString()).toBe(called.body._id);
  });

  it("does not expose patient names or tokens on the public display", async () => {
    await request(app).post("/api/tickets").send({ name: "Secret Person" });
    await request(app).post("/api/tickets").send({ name: "Waiting Person" });
    await request(app).post("/api/queue/next").set("Authorization", authHeader());
    const display = await request(app).get("/api/queue/display");
    expect(display.status).toBe(200);
    expect(display.body.serving).toHaveLength(1);
    expect(display.body.upcoming).toHaveLength(1);
    expect(display.body.serving[0].displayNumber).toBe("A001");
    const raw = JSON.stringify(display.body);
    expect(raw).not.toContain("Secret Person");
    expect(raw).not.toContain("Waiting Person");
    expect(raw).not.toContain('"token"');
    expect(raw).not.toContain('"name":"Secret');
  });
});

describe("deactivated staff are fully locked out", () => {
  it("blocks login, token refresh and walk-in joins", async () => {
    redisMock.store.clear();
    const created = await request(app)
      .post("/api/staff")
      .set("Authorization", authHeader("admin"))
      .send({ name: "Rec", email: "rec@example.com", password: "a-strong-password" });
    const id = created.body.id as string;

    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "rec@example.com", password: "a-strong-password" });
    expect(login.status).toBe(200);
    const refreshCookie = (login.headers["set-cookie"] as unknown as string[])[0].split(";")[0];

    await request(app)
      .patch(`/api/staff/${id}/active`)
      .set("Authorization", authHeader("admin"))
      .send({ isActive: false });

    expect(
      (
        await request(app)
          .post("/api/auth/login")
          .send({ email: "rec@example.com", password: "a-strong-password" })
      ).status,
    ).toBe(403);
    expect(
      (await request(app).post("/api/auth/refresh").set("Cookie", refreshCookie).send({})).status,
    ).toBe(401);

    // an old access token is not treated as staff, so it can't add a walk-in
    const joined = await request(app)
      .post("/api/tickets")
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .send({ name: "Not A Walk-in" });
    expect(joined.body.ticket.source).toBe("qr");
    expect(joined.body).not.toHaveProperty("token");
  });
});
