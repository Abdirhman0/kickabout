import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { formatMoney, type MatchDTO, type PitchAvailabilityDTO, type PublicSlot } from "@pw/contracts";
import { amChallenges, amMatches, notifications, pitchReservations, publishOutboxBatch, searchDemandLog, users } from "@pw/db";
import { createHarness, type Harness } from "./harness.ts";
import { expireChallenges, expireReservations, sendAvailabilityReminders } from "../src/modules/play/jobs.ts";

type Client = ReturnType<typeof ipClient>;
let h: Harness;
let sub: Redis;
const rt: { userId: string; type: string; kind?: string }[] = [];

const SALMIYA = { lat: 29.3352, lng: 48.0761 };
const HAWALLI = { lat: 29.3405, lng: 48.0283 };

async function drainOutbox() {
  let n: number;
  do n = await publishOutboxBatch(h.db, h.redis);
  while (n > 0);
  await new Promise((r) => setTimeout(r, 150));
}
/** Cookie-jar client with its own remote address (auth is rate-limited per IP even in tests). */
let ipSeq = 1;
function ipClient(ip: string) {
  let cookie = "";
  const send = async (method: string, url: string, payload?: unknown) => {
    const res = await h.app.inject({ method: method as "GET", url, payload: payload as Record<string, unknown> | undefined, headers: cookie ? { cookie } : {}, remoteAddress: ip });
    const set = res.headers["set-cookie"];
    if (set) cookie = (Array.isArray(set) ? set : [set])[0]!.split(";")[0]!;
    return res;
  };
  return {
    get: (u: string) => send("GET", u),
    post: (u: string, b?: unknown) => send("POST", u, b ?? {}),
    patch: (u: string, b?: unknown) => send("PATCH", u, b ?? {}),
    put: (u: string, b?: unknown) => send("PUT", u, b ?? {}),
    del: (u: string, b?: unknown) => send("DELETE", u, b),
  };
}
async function person(name: string, over: Record<string, unknown> = {}) {
  const c = ipClient(`10.9.${Math.floor(ipSeq / 250)}.${ipSeq++ % 250}`);
  const res = await c.post("/api/auth/register", { email: `p${ipSeq}-${Date.now()}@test.local`, password: "password123", displayName: name, locale: "en", consent: true });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  const { homeLabel, ...rest } = over;
  if (Object.keys(over).length) await c.patch("/api/me", { ...rest, ...(over.home ? { homeLabel: homeLabel ?? "Salmiya" } : {}) });
  return { c, me: res.json() as { id: string } };
}

let owner: { c: Client; me: { id: string } };
let A: { c: Client; me: { id: string } };
let A2: { c: Client; me: { id: string } };
let B: { c: Client; me: { id: string } };
let B2: { c: Client; me: { id: string } };
let pitchId = "";
let fieldId = "";
let teamA = "";
let teamB = "";
let inviteA = "";
let slots: PublicSlot[] = [];

beforeAll(async () => {
  h = await createHarness({ redisDb: 28 });
  sub = h.redis.duplicate();
  await sub.psubscribe("rt:user:*");
  sub.on("pmessage", (_p: string, ch: string, msg: string) => {
    const env = JSON.parse(msg) as { type: string; payload: { kind?: string } };
    rt.push({ userId: ch.slice("rt:user:".length), type: env.type, kind: env.payload.kind });
  });

  owner = await person("Owner Omar");
  await h.db.update(users).set({ role: "owner" }).where(eq(users.id, owner.me.id));
  const p = await owner.c.post("/api/owner/pitches", {
    name: "Test Night Arena", location: SALMIYA, areaLabel: "Salmiya", addressText: "Block 10", timezone: "Asia/Kuwait", currency: "KWD",
    paymentMethods: ["cash", "card_on_site"], amenities: ["parking", "lighting"], phone: "+965 0000 0000",
  });
  expect(p.statusCode).toBe(201);
  pitchId = p.json().id;
  const f = await owner.c.post("/api/owner/fields", { pitchId, name: "Field 1", format: "F5" });
  expect(f.statusCode).toBe(201);
  fieldId = f.json().id;
  const rules = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openTime: "16:00", closeTime: "02:00", slotMinutes: 60, priceMinor: 12500, peak: false }));
  expect((await owner.c.put(`/api/owner/fields/${fieldId}/rules`, { rules })).statusCode).toBe(200);

  A = await person("Ali Leader", { home: SALMIYA, homeLabel: "Salmiya" });
  A2 = await person("Ahmad Member", { home: SALMIYA, homeLabel: "Salmiya" });
  B = await person("Badr Leader", { home: HAWALLI, homeLabel: "Hawalli" });
  B2 = await person("Bilal Member", { home: HAWALLI, homeLabel: "Hawalli" });
});
afterAll(async () => {
  sub?.disconnect();
  await h?.close();
});

describe("teams & membership rules", () => {
  it("creates teams (leader), joins by invite code, enforces one team per user", async () => {
    const ra = await A.c.post("/api/am/teams", { name: "Salmiya Lights", shortCode: "slt", preferredFormat: "F5" });
    expect(ra.statusCode).toBe(201);
    expect(ra.json()).toMatchObject({ shortCode: "SLT", myRole: "leader", memberCount: 1 });
    teamA = ra.json().id;
    inviteA = ra.json().inviteCode;
    expect(inviteA).toMatch(/^[A-Z2-9]{8}$/);
    const rb = await B.c.post("/api/am/teams", { name: "Hawalli Harriers", shortCode: "HWH", preferredFormat: "F5" });
    teamB = rb.json().id;
    expect((await B2.c.post("/api/am/teams/join", { inviteCode: rb.json().inviteCode })).statusCode).toBe(200);

    const j = await A2.c.post("/api/am/teams/join", { inviteCode: inviteA.toLowerCase() });
    expect(j.statusCode).toBe(200);
    expect(j.json()).toMatchObject({ myRole: "member", memberCount: 2 });
    // one team per user
    expect((await A2.c.post("/api/am/teams", { name: "Second", shortCode: "SEC" })).json().error.code).toBe("ALREADY_IN_TEAM");
    expect((await A2.c.post("/api/am/teams/join", { inviteCode: rb.json().inviteCode })).json().error.code).toBe("ALREADY_IN_TEAM");
    expect((await A2.c.post(`/api/am/teams/${teamB}/join-requests`)).json().error.code).toBe("ALREADY_IN_TEAM");
    // members only for roster/invite code
    const asOutsider = (await B.c.get(`/api/am/teams/${teamA}`)).json();
    expect(asOutsider.inviteCode).toBeNull();
    expect(asOutsider.members).toEqual([]);
  });

  it("leader leave rules: must transfer; transfer works; alone ⇒ soft delete", async () => {
    expect((await A.c.post(`/api/am/teams/${teamA}/leave`)).json().error.code).toBe("LEADER_MUST_TRANSFER");
    expect((await A2.c.patch(`/api/am/teams/${teamA}`, { bio: "x" })).json().error.code).toBe("NOT_LEADER");

    const solo = await person("Solo Sami", { home: SALMIYA });
    const t = (await solo.c.post("/api/am/teams", { name: "Solo FC", shortCode: "SOL" })).json();
    const mate = await person("Mate Majed");
    await mate.c.post("/api/am/teams/join", { inviteCode: t.inviteCode });
    const tr = await solo.c.post(`/api/am/teams/${t.id}/transfer-leadership`, { userId: mate.me.id });
    expect(tr.statusCode).toBe(200);
    expect(tr.json().leaderUserId).toBe(mate.me.id);
    expect((await solo.c.post(`/api/am/teams/${t.id}/leave`)).json()).toEqual({ left: true, teamDeleted: false });
    expect((await mate.c.post(`/api/am/teams/${t.id}/leave`)).json()).toEqual({ left: true, teamDeleted: true });
    const after = (await mate.c.get(`/api/am/teams/${t.id}`)).json();
    expect(after.deleted).toBe(true);
    // free to create a new team after leaving
    expect((await mate.c.post("/api/am/teams", { name: "Phoenix", shortCode: "PHX", home: SALMIYA, homeLabel: "Salmiya" })).statusCode).toBe(201);
  });

  it("join requests: leader accepts", async () => {
    const x = await person("Xavi Guest");
    const r = await x.c.post(`/api/am/teams/${teamB}/join-requests`);
    expect(r.statusCode).toBe(201);
    const det = (await B.c.get(`/api/am/teams/${teamB}`)).json();
    expect(det.joinRequests.map((j: { userId: string }) => j.userId)).toContain(x.me.id);
    expect((await B2.c.patch(`/api/am/join-requests/${r.json().id}`, { action: "accept" })).json().error.code).toBe("NOT_LEADER");
    expect((await B.c.patch(`/api/am/join-requests/${r.json().id}`, { action: "accept" })).json().status).toBe("accepted");
    // leave again so team B stays at two members for counts below
    expect((await x.c.post(`/api/am/teams/${teamB}/leave`)).statusCode).toBe(200);
  });

  it("nearby teams: PostGIS radius, distance rounded to 0.5 km, never exact coordinates", async () => {
    const r = await A.c.get(`/api/am/teams/nearby?lat=${SALMIYA.lat}&lng=${SALMIYA.lng}&radiusKm=15`);
    expect(r.statusCode).toBe(200);
    const list = r.json() as { id: string; distanceKm: number; areaPoint: { lat: number; lng: number }; isMine: boolean }[];
    const b = list.find((t) => t.id === teamB)!;
    expect(b.distanceKm * 2).toBe(Math.round(b.distanceKm * 2));
    expect(b.distanceKm).toBeGreaterThan(3.5);
    expect(b.distanceKm).toBeLessThan(6);
    expect(JSON.stringify(b)).not.toContain("29.3405");
    expect(b.areaPoint.lat * 50).toBeCloseTo(Math.round(b.areaPoint.lat * 50), 6);
    expect(list.find((t) => t.id === teamA)!.isMine).toBe(true);
    const far = (await A.c.get(`/api/am/teams/nearby?lat=39.93&lng=32.85&radiusKm=10`)).json();
    expect(far.find((t: { id: string }) => t.id === teamB)).toBeUndefined();
  });
});

describe("pitches & free slots", () => {
  it("search returns freeSlotCount and writes the demand log", async () => {
    const before = (await h.db.select({ n: sql<number>`count(*)::int` }).from(searchDemandLog))[0]!.n;
    const day = (await A.c.get(`/api/pitches/${pitchId}/availability?days=2`)).json() as PitchAvailabilityDTO;
    const tomorrow = day.fields[0]!.days[1]!.date;
    const r = await A.c.get(`/api/pitches?lat=${SALMIYA.lat}&lng=${SALMIYA.lng}&radiusKm=5&date=${tomorrow}&format=F5`);
    const p = r.json().find((x: { id: string }) => x.id === pitchId);
    expect(p).toMatchObject({ freeSlotCount: 10, isClaimed: true, currency: "KWD", formats: ["F5"], minPriceMinor: 12500 });
    const after = (await h.db.select({ n: sql<number>`count(*)::int` }).from(searchDemandLog))[0]!.n;
    expect(after).toBe(before + 1);
  });

  it("availability endpoint returns 7 days with KWD prices (3 decimals)", async () => {
    const r = await A.c.get(`/api/pitches/${pitchId}/availability?days=7`);
    const a = r.json() as PitchAvailabilityDTO;
    expect(a.days).toBe(7);
    expect(a.fields[0]!.days).toHaveLength(7);
    slots = a.fields[0]!.days[2]!.slots; // the day after tomorrow — far from "now"
    expect(slots).toHaveLength(10);
    const s = slots[0]!;
    expect(s).toMatchObject({ status: "free", priceMinor: 12500, currency: "KWD", localTime: "16:00" });
    expect(formatMoney(s.priceMinor, s.currency, "en")).toMatch(/^KWD\s12\.500$/);
    expect(formatMoney(s.priceMinor, s.currency, "ar-KW").replace(/[^0-9٠-٩]/g, "")).toHaveLength(5);
  });

  it("unclaimed pitch ⇒ PITCH_UNCLAIMED", async () => {
    const [p] = await h.sql`insert into pitches (name, geom, timezone, currency, is_claimed) values ('Unclaimed Five', ST_SetSRID(ST_MakePoint(48.07, 29.33),4326)::geography, 'Asia/Kuwait', 'KWD', false) returning id`;
    const [f] = await h.sql`insert into pitch_fields (pitch_id, name, format) values (${p!.id}, 'F', 'F5') returning id`;
    const r = await A.c.post(`/api/pitches/${p!.id}/reservations`, { fieldId: f!.id, startAt: slots[0]!.startAt });
    expect(r.json().error.code).toBe("PITCH_UNCLAIMED");
    const d = (await A.c.get(`/api/pitches/${p!.id}`)).json();
    expect(d).toMatchObject({ isClaimed: false, freeSlotCount: null });
  });
});

describe("challenge → accept → owner confirm (realtime)", () => {
  let challengeId = "";
  let matchId = "";
  let reservationId = "";

  it("only leaders challenge; blocked teams cannot be challenged", async () => {
    const bad = await A2.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[3]!.startAt, format: "F5" });
    expect(bad.json().error.code).toBe("NOT_LEADER");
    await B.c.post(`/api/am/teams/${teamB}/block`, { teamId: teamA });
    expect((await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[3]!.startAt, format: "F5" })).json().error.code).toBe("TEAM_BLOCKED");
    await B.c.del(`/api/am/teams/${teamB}/block/${teamA}`);
  });

  it("leader A challenges B; B sees it; B accepts ⇒ match awaiting_pitch + reservation requested", async () => {
    await drainOutbox();
    rt.length = 0;
    const r = await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[3]!.startAt, format: "F5", message: "Friendly?" });
    expect(r.statusCode).toBe(201);
    const c = r.json();
    challengeId = c.id;
    const created = Date.parse(c.createdAt);
    expect(Date.parse(c.expiresAt)).toBe(Math.min(created + 24 * 3600e3, Date.parse(c.slotStart) - 2 * 3600e3));
    expect((await B.c.get("/api/am/challenges")).json().incoming.map((x: { id: string }) => x.id)).toContain(challengeId);
    expect((await B2.c.patch(`/api/am/challenges/${challengeId}`, { action: "accept" })).json().error.code).toBe("NOT_LEADER");

    const acc = await B.c.patch(`/api/am/challenges/${challengeId}`, { action: "accept" });
    expect(acc.statusCode).toBe(200);
    expect(acc.json().status).toBe("accepted");
    matchId = acc.json().matchId;
    const m = (await A.c.get(`/api/am/matches/${matchId}`)).json() as MatchDTO;
    expect(m.status).toBe("awaiting_pitch");
    expect(m.reservation).toMatchObject({ status: "requested", priceMinor: 12500, currency: "KWD" });
    reservationId = m.reservation!.id;
    // slot now pending for everybody
    const av = (await A2.c.get(`/api/pitches/${pitchId}/availability?days=3`)).json() as PitchAvailabilityDTO;
    expect(av.fields[0]!.days[2]!.slots[3]!.status).toBe("pending");

    await drainOutbox();
    const got = (u: string, kind: string) => rt.some((x) => x.userId === u && x.type === "play.changed" && x.kind === kind);
    for (const u of [A.me.id, A2.me.id, B.me.id, B2.me.id]) expect(got(u, "challenge.created")).toBe(true);
    for (const u of [A.me.id, A2.me.id, B.me.id, B2.me.id, owner.me.id]) expect(got(u, "challenge.accepted")).toBe(true);
    expect(rt.some((x) => x.userId === B.me.id && x.type === "user.notification")).toBe(true); // challenge received
    expect(rt.some((x) => x.userId === owner.me.id && x.type === "user.notification")).toBe(true); // new request
  });

  it("owner sees the request in the inbox (sorted by expiry) and confirms ⇒ both teams' match confirmed", async () => {
    const inbox = (await owner.c.get("/api/owner/reservations?status=requested")).json();
    expect(inbox.map((r: { id: string }) => r.id)).toContain(reservationId);
    const item = inbox.find((r: { id: string }) => r.id === reservationId);
    expect(item.team.name).toBe("Salmiya Lights");
    expect(item.requester.displayName).toBe("Ali Leader");
    expect((await A.c.patch(`/api/owner/reservations/${reservationId}`, { action: "confirm" })).statusCode).toBe(403);

    await drainOutbox();
    rt.length = 0;
    const conf = await owner.c.patch(`/api/owner/reservations/${reservationId}`, { action: "confirm" });
    expect(conf.statusCode).toBe(200);
    expect(conf.json().status).toBe("confirmed");
    for (const c of [A.c, B.c, A2.c, B2.c]) expect(((await c.get(`/api/am/matches/${matchId}`)).json() as MatchDTO).status).toBe("confirmed");
    await drainOutbox();
    for (const u of [A.me.id, A2.me.id, B.me.id, B2.me.id, owner.me.id]) {
      expect(rt.some((x) => x.userId === u && x.type === "play.changed" && x.kind === "reservation.confirmed")).toBe(true);
    }
    for (const u of [A.me.id, A2.me.id, B.me.id, B2.me.id]) expect(rt.some((x) => x.userId === u && x.type === "user.notification")).toBe(true);
    const n = await h.db.select().from(notifications).where(eq(notifications.userId, B2.me.id));
    expect(n.map((x) => (x.payload as { titleKey: string }).titleKey)).toContain("play:notify.reservationConfirmed.title");
    const cal = (await owner.c.get(`/api/owner/calendar?pitchId=${pitchId}&days=3`)).json();
    expect(cal.fields[0].days[2].cells[3]).toMatchObject({ kind: "confirmed", label: "Salmiya Lights" });
  });

  it("availability counts update (going/needed) and push play.changed to both teams", async () => {
    await drainOutbox();
    rt.length = 0;
    const r = await A2.c.put(`/api/am/matches/${matchId}/availability`, { status: "going" });
    expect(r.statusCode).toBe(200);
    expect((r.json() as MatchDTO).availability.home).toEqual({ going: 1, guests: 0, needed: 5 });
    await A.c.put(`/api/am/matches/${matchId}/availability`, { status: "going" });
    const m = (await B.c.get(`/api/am/matches/${matchId}`)).json() as MatchDTO;
    expect(m.availability.home.going).toBe(2);
    expect(m.availability.away).toEqual({ going: 0, guests: 0, needed: 5 });
    expect(m.myStatus).toBeNull(); // no row ⇒ not going
    await A2.c.put(`/api/am/matches/${matchId}/availability`, { status: "not_going" });
    expect(((await A.c.get(`/api/am/matches/${matchId}`)).json() as MatchDTO).availability.home.going).toBe(1);
    await drainOutbox();
    for (const u of [A.me.id, B.me.id, B2.me.id]) expect(rt.some((x) => x.userId === u && x.kind === "availability.changed")).toBe(true);
    // outsiders cannot answer
    const o = await person("Outsider Omar");
    expect((await o.c.put(`/api/am/matches/${matchId}/availability`, { status: "going" })).statusCode).toBe(403);
  });

  it("double booking fails with SLOT_TAKEN (algorithm + exclusion constraint)", async () => {
    // same slot again
    expect((await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[3]!.startAt, format: "F5" })).json().error.code).toBe("SLOT_TAKEN");
    expect((await A2.c.post(`/api/pitches/${pitchId}/reservations`, { fieldId, startAt: slots[3]!.startAt })).json().error.code).toBe("SLOT_TAKEN");
    // a challenge is pending for slot 5; meanwhile a player requests the slot → accept hits the exclusion constraint path
    const c2 = (await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[5]!.startAt, format: "F5" })).json();
    const direct = await A2.c.post(`/api/pitches/${pitchId}/reservations`, { fieldId, startAt: slots[5]!.startAt, contactNote: "walk-in" });
    expect(direct.statusCode).toBe(201);
    const acc = await B.c.patch(`/api/am/challenges/${c2.id}`, { action: "accept" });
    expect(acc.statusCode).toBe(409);
    expect(acc.json().error.code).toBe("SLOT_TAKEN");
    expect((await h.db.select().from(amChallenges).where(eq(amChallenges.id, c2.id)))[0]!.status).toBe("pending"); // rolled back
    // raw insert overlapping a held slot is rejected by the EXCLUDE constraint and mapped to SLOT_TAKEN
    await expect(
      h.db.insert(pitchReservations).values({
        fieldId, startAt: new Date(slots[5]!.startAt), endAt: new Date(slots[5]!.endAt), status: "requested", quotedPriceMinor: 1, currency: "KWD", expiresAt: new Date(Date.now() + 3600e3),
      }),
    ).rejects.toMatchObject({ cause: { code: "23P01" } });
    // owner block over a held slot is refused too
    expect((await owner.c.post(`/api/owner/fields/${fieldId}/blocks`, { startAt: slots[5]!.startAt, endAt: slots[5]!.endAt })).json().error.code).toBe("SLOT_TAKEN");
    // race: two challenges for the same free slot accepted concurrently → exactly one wins, the other SLOT_TAKEN
    const C = await person("Cyrus Leader", { home: SALMIYA });
    await C.c.post("/api/am/teams", { name: "Cyrus Club", shortCode: "CYC", preferredFormat: "F5" });
    const x1 = (await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[4]!.startAt, format: "F5" })).json();
    const x2 = (await C.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[4]!.startAt, format: "F5" })).json();
    const race = await Promise.all([B.c.patch(`/api/am/challenges/${x1.id}`, { action: "accept" }), B.c.patch(`/api/am/challenges/${x2.id}`, { action: "accept" })]);
    expect(race.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(race.find((r) => r.statusCode === 409)!.json().error.code).toBe("SLOT_TAKEN");
    const won = race.find((r) => r.statusCode === 200)!.json();
    const wonMatch = (await B.c.get(`/api/am/matches/${won.matchId}`)).json() as MatchDTO;
    await owner.c.patch(`/api/owner/reservations/${wonMatch.reservation!.id}`, { action: "decline" });
    // requester cancels → slot free again
    expect((await A2.c.patch(`/api/reservations/${direct.json().id}`, { action: "cancel" })).json().status).toBe("cancelled");
    expect((await B.c.patch(`/api/am/challenges/${c2.id}`, { action: "decline" })).json().status).toBe("declined");
  });

  it("availability locks 30 minutes before kickoff", async () => {
    await h.db.update(amMatches).set({ slotStart: new Date(Date.now() + 20 * 60e3) }).where(eq(amMatches.id, matchId));
    const r = await A.c.put(`/api/am/matches/${matchId}/availability`, { status: "going" });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("AVAILABILITY_LOCKED");
    expect(((await A.c.get(`/api/am/matches/${matchId}`)).json() as MatchDTO).locked).toBe(true);
    await h.db.update(amMatches).set({ slotStart: new Date(slots[3]!.startAt) }).where(eq(amMatches.id, matchId));
  });

  it("need players: open slot visible to nearby guests, apply, leader accepts ⇒ counts as going", async () => {
    const os = await A.c.post(`/api/am/matches/${matchId}/open-slots`, { needed: 2, positionHint: "GK" });
    expect(os.statusCode).toBe(201);
    const guest = await person("Guest Gani", { home: SALMIYA, homeLabel: "Salmiya" });
    expect((await guest.c.get("/api/am/open-slots/nearby")).json()).toMatchObject({ availableAsGuest: false, slots: [] });
    await guest.c.patch("/api/me", { availableAsGuest: true, guestRadiusKm: 5 });
    const list = (await guest.c.get("/api/am/open-slots/nearby")).json();
    expect(list.slots).toHaveLength(1);
    const slotId = list.slots[0].id;
    expect(list.slots[0]).toMatchObject({ needed: 2, positionHint: "GK", team: { id: teamA } });
    // too far away
    const far = await person("Far Fahad", { home: { lat: 29.1, lng: 48.1 }, homeLabel: "Ahmadi", availableAsGuest: true, guestRadiusKm: 5 });
    expect((await far.c.get("/api/am/open-slots/nearby")).json().slots).toHaveLength(0);
    // team members never see their own match
    await A2.c.patch("/api/me", { availableAsGuest: true });
    expect((await A2.c.get("/api/am/open-slots/nearby")).json().slots).toHaveLength(0);

    const ap = await guest.c.post(`/api/am/open-slots/${slotId}/apply`);
    expect(ap.statusCode).toBe(201);
    const m1 = (await A.c.get(`/api/am/matches/${matchId}`)).json() as MatchDTO;
    const appRow = m1.openSlots[0]!.applications[0]!;
    expect(appRow.userId).toBe(guest.me.id);
    expect((await A.c.patch(`/api/am/slot-applications/${appRow.id}`, { action: "accept" })).json().status).toBe("accepted");
    const m2 = (await guest.c.get(`/api/am/matches/${matchId}`)).json() as MatchDTO;
    expect(m2.myRole).toBe("guest");
    expect(m2.availability.home.guests).toBe(1);
    expect(m2.availability.home.going).toBe(2); // A + guest
  });

  it("availability reminder 24 h before kickoff (once)", async () => {
    await h.db.update(amMatches).set({ slotStart: new Date(Date.now() + 23 * 3600e3) }).where(eq(amMatches.id, matchId));
    const n1 = await sendAvailabilityReminders(h.deps);
    expect(n1).toBeGreaterThan(0);
    expect(await sendAvailabilityReminders(h.deps)).toBe(0);
    const notes = await h.db.select().from(notifications).where(eq(notifications.userId, B2.me.id));
    expect(notes.some((x) => x.kind === "availability.reminder")).toBe(true);
    await h.db.update(amMatches).set({ slotStart: new Date(slots[3]!.startAt) }).where(eq(amMatches.id, matchId));
  });
});

describe("expiry", () => {
  it("challenge expires (job) and accept returns CHALLENGE_EXPIRED", async () => {
    const c = (await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[7]!.startAt, format: "F5" })).json();
    await h.db.update(amChallenges).set({ expiresAt: new Date(Date.now() - 60e3) }).where(eq(amChallenges.id, c.id));
    expect(await expireChallenges(h.deps)).toBe(1);
    const r = await B.c.patch(`/api/am/challenges/${c.id}`, { action: "accept" });
    expect(r.json().error.code).toBe("CHALLENGE_EXPIRED");

    // accept after expires_at but before the job ran → also expired
    const c2 = (await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[8]!.startAt, format: "F5" })).json();
    await h.db.update(amChallenges).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(amChallenges.id, c2.id));
    expect((await B.c.patch(`/api/am/challenges/${c2.id}`, { action: "accept" })).json().error.code).toBe("CHALLENGE_EXPIRED");
    expect((await h.db.select().from(amChallenges).where(eq(amChallenges.id, c2.id)))[0]!.status).toBe("expired");
  });

  it("challenges are limited to 5/day/team", async () => {
    const r = await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[9]!.startAt, format: "F5" });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe("RATE_LIMITED");
    await h.db.update(amChallenges).set({ createdAt: new Date(Date.now() - 2 * 86400e3) }).where(eq(amChallenges.fromTeamId, teamA));
  });

  it("reservation expiry cancels the match and notifies both teams", async () => {
    const c = (await A.c.post("/api/am/challenges", { toTeamId: teamB, fieldId, slotStart: slots[9]!.startAt, format: "F5" })).json();
    const acc = (await B.c.patch(`/api/am/challenges/${c.id}`, { action: "accept" })).json();
    const m = (await A.c.get(`/api/am/matches/${acc.matchId}`)).json() as MatchDTO;
    expect(Date.parse(m.reservation!.expiresAt)).toBeLessThanOrEqual(Date.now() + 2 * 3600e3 + 5000);
    await h.db.update(pitchReservations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(pitchReservations.id, m.reservation!.id));
    expect(await expireReservations(h.deps)).toBe(1);
    const after = (await B.c.get(`/api/am/matches/${acc.matchId}`)).json() as MatchDTO;
    expect(after.status).toBe("cancelled");
    expect(after.reservation!.status).toBe("expired");
    for (const u of [A.me.id, B2.me.id]) {
      const notes = await h.db.select().from(notifications).where(eq(notifications.userId, u));
      expect(notes.some((x) => x.kind === "reservation.expired")).toBe(true);
    }
    // the slot is free again
    const av = (await A.c.get(`/api/pitches/${pitchId}/availability?days=3`)).json() as PitchAvailabilityDTO;
    expect(av.fields[0]!.days[2]!.slots[9]!.status).toBe("free");
  });

  it("owner decline cancels the match", async () => {
    const r = (await A2.c.post(`/api/pitches/${pitchId}/reservations`, { fieldId, startAt: slots[6]!.startAt, contactNote: "call me" })).json();
    expect(r.status).toBe("requested");
    expect((await owner.c.patch(`/api/owner/reservations/${r.id}`, { action: "decline" })).json().status).toBe("declined");
    expect((await owner.c.patch(`/api/owner/reservations/${r.id}`, { action: "confirm" })).json().error.code).toBe("INVALID_STATE");
  });
});

describe("owner console", () => {
  it("blocks, deals, recurring change public availability; analytics returns the heatmap", async () => {
    const block = await owner.c.post(`/api/owner/fields/${fieldId}/blocks`, { startAt: slots[0]!.startAt, endAt: slots[0]!.endAt, reason: "phone_booking", note: "Phone: Yousef" });
    expect(block.statusCode).toBe(201);
    const deal = await owner.c.post("/api/owner/deals", { discountPct: 20, items: [{ fieldId, startAt: slots[1]!.startAt, endAt: slots[1]!.endAt }] });
    expect(deal.statusCode).toBe(201);
    const local = slots[2]!;
    const weekday = new Date(`${local.localDate}T12:00:00Z`).getUTCDay();
    const rec = await owner.c.post("/api/owner/recurring", { fieldId, weekday, startTime: local.localTime, durationMin: 60, label: "Company team", fromDate: local.localDate });
    expect(rec.statusCode).toBe(201);
    const av = (await A.c.get(`/api/pitches/${pitchId}/availability?days=3`)).json() as PitchAvailabilityDTO;
    const d = av.fields[0]!.days[2]!.slots;
    expect(d[0]!.status).toBe("booked");
    expect(d[1]).toMatchObject({ status: "free", dealPct: 20, priceMinor: 10000, basePriceMinor: 12500 });
    expect(d[2]!.status).toBe("booked");
    const cal = (await owner.c.get(`/api/owner/calendar?pitchId=${pitchId}&days=3`)).json();
    expect(cal.fields[0].days[2].cells.slice(0, 3).map((c: { kind: string }) => c.kind)).toEqual(["block", "free", "recurring"]);

    const an = await owner.c.get(`/api/owner/analytics?pitchId=${pitchId}`);
    expect(an.statusCode).toBe(200);
    const a = an.json();
    expect(a.currency).toBe("KWD");
    expect(a.occupancy.length).toBeGreaterThan(0);
    expect(a.occupancy.every((c: { pct: number }) => c.pct >= 0 && c.pct <= 100)).toBe(true);
    expect(a.revenueMinor).toBe(12500);
    expect(a.topTeams[0]).toMatchObject({ teamId: teamA });
    // missed demand: a dated search with no free slot within 5 km
    await h.db.insert(searchDemandLog).values({ geom: SALMIYA, radiusKm: 5, wantedDate: local.localDate, format: "F5", resultPitchIds: [pitchId], hadFreeSlot: false });
    expect((await owner.c.get(`/api/owner/analytics?pitchId=${pitchId}`)).json().missedDemand.total).toBeGreaterThanOrEqual(1);
  });

  it("players cannot reach owner routes; owners only their own pitches", async () => {
    expect((await A.c.get("/api/owner/pitches")).statusCode).toBe(403);
    const other = await person("Other Owner");
    await h.db.update(users).set({ role: "owner" }).where(eq(users.id, other.me.id));
    expect((await other.c.get(`/api/owner/calendar?pitchId=${pitchId}`)).statusCode).toBe(403);
    expect((await other.c.get("/api/owner/pitches")).json()).toEqual([]);
  });

  it("dashboard aggregate /am/me", async () => {
    const r = (await A.c.get("/api/am/me")).json();
    expect(r.team.id).toBe(teamA);
    expect(r.matches.length).toBeGreaterThan(0);
  });
});
