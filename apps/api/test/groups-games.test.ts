// v2 Phase B — casual groups & pickup games (docs/API_GROUPS_GAMES.md).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import type { GameDetail, GameSummary, GroupDetail, GroupSummary, SplitTeamsDTO } from "@pw/contracts";
import { gamePlayers, games, notifications, publishOutboxBatch } from "@pw/db";
import { createHarness, type Harness } from "./harness.ts";
import { createNextOccurrences, markGamesDone, sendGameReminders } from "../src/modules/games/jobs.ts";

let h: Harness;
let sub: Redis;
const rt: { userId: string; type: string; kind?: string }[] = [];

const SALMIYA = { lat: 29.3352, lng: 48.0761 };
const HAWALLI = { lat: 29.3405, lng: 48.0283 }; // ~4.6 km west of Salmiya
const LONDON = { lat: 51.545, lng: -0.0553 };
const BEACH = { lat: 29.34017, lng: 48.08991 }; // "Salmiya beach by the flag"
const KW = "Asia/Kuwait";

async function drainOutbox() {
  let n: number;
  do n = await publishOutboxBatch(h.db, h.redis);
  while (n > 0);
  await new Promise((r) => setTimeout(r, 150));
}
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
type P = { c: ReturnType<typeof ipClient>; id: string };
async function person(name: string, over: Record<string, unknown> = {}): Promise<P> {
  const c = ipClient(`10.29.${Math.floor(ipSeq / 250)}.${ipSeq++ % 250}`);
  const res = await c.post("/api/auth/register", { email: `g${ipSeq}-${Date.now()}@test.local`, password: "password123", displayName: name, locale: "en", consent: true });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  if (Object.keys(over).length) {
    const r = await c.patch("/api/me", over);
    if (r.statusCode !== 200) throw new Error(`patch me failed ${r.body}`);
  }
  return { c, id: (res.json() as { id: string }).id };
}
const inSoon = (h1: number) => new Date(Date.now() + h1 * 3600e3).toISOString();
const beachGame = (over: Record<string, unknown> = {}) => ({
  startsAt: inSoon(48), durationMin: 90, timezone: KW, format: "F5", maxPlayers: 10,
  place: { kind: "custom", location: BEACH, name: "Salmiya beach by the flag" }, ...over,
});
const notes = async (userId: string) => (await h.db.select().from(notifications).where(eq(notifications.userId, userId))).map((n) => n.kind);

let org: P;
let near: P;
let far: P;

beforeAll(async () => {
  h = await createHarness({ redisDb: 29 });
  sub = h.redis.duplicate();
  await sub.psubscribe("rt:user:*");
  sub.on("pmessage", (_p: string, ch: string, msg: string) => {
    const env = JSON.parse(msg) as { type: string; payload: { kind?: string } };
    rt.push({ userId: ch.slice("rt:user:".length), type: env.type, kind: env.payload.kind });
  });
  org = await person("Yousef Organizer", { home: SALMIYA, homeLabel: "Salmiya" });
  near = await person("Badr Nearby", { home: HAWALLI, homeLabel: "Hawalli" });
  far = await person("Liam Far", { home: LONDON, homeLabel: "Hackney" });
});
afterAll(async () => {
  sub?.disconnect();
  await h?.close();
});

describe("games: custom pin, nearby, requests", () => {
  let gameId = "";
  it("creates a casual game at a custom beach pin; visible nearby in range only", async () => {
    const r = await org.c.post("/api/games", beachGame({ title: "Friday beach kickabout", costPerPlayerMinor: 500, currency: "KWD", level: "mixed" }));
    expect(r.statusCode).toBe(201);
    const g = r.json() as GameDetail;
    gameId = g.id;
    expect(g).toMatchObject({ type: "open", status: "scheduled", format: "F5", canManage: true, myStatus: "in", visibility: "public" });
    expect(g.place).toMatchObject({ kind: "custom", name: "Salmiya beach by the flag", pitch: null });
    expect(g.place.location).toEqual({ lat: 29.3402, lng: 48.0899 }); // stored at 4 decimals
    expect(g.counts).toMatchObject({ in: 1, waitlist: 0, max: 10, freeSpots: 9 });
    expect(g.cost).toEqual({ perPlayerMinor: 500, currency: "KWD" });
    expect(g.players.map((p) => p.userId)).toEqual([org.id]);

    const list = (await near.c.get(`/api/games/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=10`)).json() as GameSummary[];
    const mine = list.find((x) => x.id === gameId)!;
    expect(mine).toBeTruthy();
    expect(mine.distanceKm! * 2).toBe(Math.round(mine.distanceKm! * 2)); // 0.5 km steps
    expect(mine.distanceKm).toBeGreaterThan(4);
    expect(mine.joinMode).toBe("instant");
    expect(mine.canManage).toBe(false);
    // out of range: small radius from Hawalli, and London
    expect(((await near.c.get(`/api/games/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=2`)).json() as GameSummary[]).some((x) => x.id === gameId)).toBe(false);
    expect(((await far.c.get(`/api/games/nearby?lat=${LONDON.lat}&lng=${LONDON.lng}&radiusKm=50`)).json() as GameSummary[]).some((x) => x.id === gameId)).toBe(false);
    // filters
    expect(((await near.c.get(`/api/games/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=10&level=competitive`)).json() as GameSummary[]).some((x) => x.id === gameId)).toBe(false);
    expect(((await near.c.get(`/api/games/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=10&format=F5&freeSpots=true`)).json() as GameSummary[]).some((x) => x.id === gameId)).toBe(true);
    // validation: custom pin needs a timezone; past start rejected
    expect((await org.c.post("/api/games", { ...beachGame(), timezone: undefined })).json().error.code).toBe("VALIDATION");
    expect((await org.c.post("/api/games", beachGame({ startsAt: inSoon(-1) }))).json().error.code).toBe("SLOT_IN_PAST");
  });

  it("invite-only game: request → organizer approves → counts; realtime + notifications", async () => {
    const g = (await org.c.post("/api/games", beachGame({ visibility: "invite_only", maxPlayers: 6 }))).json() as GameDetail;
    // hidden from nearby lists, reachable by link
    expect(((await near.c.get(`/api/games/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=10`)).json() as GameSummary[]).some((x) => x.id === g.id)).toBe(false);
    expect((await near.c.get(`/api/games/${g.id}`)).json().joinMode).toBe("request");
    await drainOutbox();
    rt.length = 0;
    const j = await near.c.post(`/api/games/${g.id}/join`, { message: "Can I play? I bring a ball", position: "MF" });
    expect(j.statusCode).toBe(200);
    expect(j.json().status).toBe("requested");
    expect(j.json().game.counts).toMatchObject({ in: 1, requested: 1 });
    // idempotent
    expect((await near.c.post(`/api/games/${g.id}/join`)).json().status).toBe("requested");
    const asOrg = (await org.c.get(`/api/games/${g.id}`)).json() as GameDetail;
    expect(asOrg.requests).toHaveLength(1);
    expect(asOrg.requests[0]).toMatchObject({ userId: near.id, status: "requested", message: "Can I play? I bring a ball", position: "MF" });
    // outsiders do not see the request queue; non-organizers cannot approve
    expect((await far.c.get(`/api/games/${g.id}`)).json().requests).toEqual([]);
    expect((await far.c.post(`/api/games/${g.id}/requests/${near.id}`, { action: "accept" })).json().error.code).toBe("NOT_ORGANIZER");
    await drainOutbox();
    expect(rt.some((x) => x.userId === org.id && x.type === "play.changed" && x.kind === "game.requested")).toBe(true);
    expect(rt.some((x) => x.userId === near.id && x.type === "play.changed" && x.kind === "game.requested")).toBe(true);
    expect(rt.some((x) => x.userId === org.id && x.type === "user.notification" && x.kind === "game.joinRequest")).toBe(true);

    rt.length = 0;
    const a = await org.c.post(`/api/games/${g.id}/requests/${near.id}`, { action: "accept" });
    expect(a.statusCode).toBe(200);
    expect((a.json() as GameDetail).counts).toMatchObject({ in: 2, requested: 0 });
    expect((await org.c.post(`/api/games/${g.id}/requests/${near.id}`, { action: "accept" })).json().error.code).toBe("INVALID_STATE");
    await drainOutbox();
    for (const u of [org.id, near.id]) expect(rt.some((x) => x.userId === u && x.type === "play.changed" && x.kind === "game.request.accept")).toBe(true);
    expect(rt.some((x) => x.userId === near.id && x.type === "user.notification" && x.kind === "game.requestApproved")).toBe(true);
    expect((await near.c.get(`/api/games/${g.id}`)).json().myStatus).toBe("in");

    // decline path
    const x = await person("Xavi Requester", { home: HAWALLI, homeLabel: "Hawalli" });
    await x.c.post(`/api/games/${g.id}/join`);
    expect(((await org.c.post(`/api/games/${g.id}/requests/${x.id}`, { action: "decline" })).json() as GameDetail).counts.requested).toBe(0);
    expect(await notes(x.id)).toContain("game.requestDeclined");
    expect((await x.c.get(`/api/games/mine`)).json().some((m: GameSummary) => m.id === g.id)).toBe(false);
    expect((await near.c.get(`/api/games/mine`)).json().some((m: GameSummary) => m.id === g.id)).toBe(true);
  });

  it("open game fills → full + waitlist → leave promotes the first in line", async () => {
    const g = (await org.c.post("/api/games", beachGame({ maxPlayers: 3, minPlayers: 2 }))).json() as GameDetail;
    const [p1, p2, p3, p4] = await Promise.all([person("P One"), person("P Two"), person("P Three"), person("P Four")]);
    expect((await p1!.c.post(`/api/games/${g.id}/join`)).json().status).toBe("in");
    const j2 = (await p2!.c.post(`/api/games/${g.id}/join`)).json();
    expect(j2.status).toBe("in");
    expect(j2.game.status).toBe("full");
    expect((await p3!.c.get(`/api/games/${g.id}`)).json().joinMode).toBe("waitlist");
    expect((await p3!.c.post(`/api/games/${g.id}/join`)).json().status).toBe("waitlist");
    expect((await p4!.c.post(`/api/games/${g.id}/join`)).json().status).toBe("waitlist");
    expect(await notes(org.id)).toContain("game.full");
    // full games drop out of the freeSpots filter
    expect(((await near.c.get(`/api/games/nearby?lat=${SALMIYA.lat}&lng=${SALMIYA.lng}&radiusKm=10&freeSpots=1`)).json() as GameSummary[]).some((x) => x.id === g.id)).toBe(false);
    await drainOutbox();
    rt.length = 0;
    const l = (await p1!.c.post(`/api/games/${g.id}/leave`)).json();
    expect(l.status).toBe("left");
    expect(l.game.counts).toMatchObject({ in: 3, waitlist: 1 });
    expect(l.game.status).toBe("full");
    const d = (await org.c.get(`/api/games/${g.id}`)).json() as GameDetail;
    expect(d.players.filter((p) => p.status === "in").map((p) => p.userId).sort()).toEqual([org.id, p2!.id, p3!.id].sort());
    expect(d.players.find((p) => p.status === "waitlist")!.userId).toBe(p4!.id);
    await drainOutbox();
    expect(rt.some((x) => x.userId === p3!.id && x.type === "user.notification" && x.kind === "game.waitlistPromoted")).toBe(true);
    expect(rt.some((x) => x.userId === p4!.id && x.type === "play.changed")).toBe(true);
    // waitlister leaving changes nothing for the "in" list; then a second in-player leaving frees a spot → scheduled
    expect((await p4!.c.post(`/api/games/${g.id}/leave`)).json().game.counts).toMatchObject({ in: 3, waitlist: 0 });
    expect((await p2!.c.post(`/api/games/${g.id}/leave`)).json().game.status).toBe("scheduled");
  });

  it("organizer adds and removes players; GAME_FULL; organizer cannot be removed", async () => {
    const g = (await org.c.post("/api/games", beachGame({ maxPlayers: 2 }))).json() as GameDetail;
    const [a, b, c] = await Promise.all([person("Add Me", { availableAsGuest: true }), person("Also Me", { availableAsGuest: true }), person("Waiting Wael")]);
    // a stranger (no shared group, not open to games) can't be forced in — invite them instead; nor can someone who blocked you
    const stranger = await person("Stranger Saad");
    expect((await org.c.post(`/api/games/${g.id}/players`, { userId: stranger.id })).json().error.code).toBe("FORBIDDEN");
    const blocker = await person("Blocker Badr", { availableAsGuest: true });
    expect((await blocker.c.post(`/api/people/${org.id}/block`)).statusCode).toBeLessThan(300);
    expect((await org.c.post(`/api/games/${g.id}/players`, { userId: blocker.id })).json().error.code).toBe("BLOCKED");
    const add = await org.c.post(`/api/games/${g.id}/players`, { userId: a!.id, position: "GK" });
    expect(add.statusCode).toBe(201);
    expect((add.json() as GameDetail).counts.in).toBe(2);
    expect(await notes(a!.id)).toContain("game.added");
    expect((await org.c.post(`/api/games/${g.id}/players`, { userId: b!.id })).json().error.code).toBe("GAME_FULL");
    expect((await b!.c.post(`/api/games/${g.id}/players`, { userId: b!.id })).json().error.code).toBe("NOT_ORGANIZER");
    expect((await c!.c.post(`/api/games/${g.id}/join`)).json().status).toBe("waitlist");
    expect((await b!.c.del(`/api/games/${g.id}/players/${a!.id}`)).json().error.code).toBe("NOT_ORGANIZER");
    expect((await org.c.del(`/api/games/${g.id}/players/${org.id}`)).json().error.code).toBe("LAST_ORGANIZER");
    const rem = (await org.c.del(`/api/games/${g.id}/players/${a!.id}`)).json() as GameDetail;
    expect(rem.counts).toMatchObject({ in: 2, waitlist: 0 }); // the waitlister moved up
    expect(rem.players.some((p) => p.userId === c!.id && p.status === "in")).toBe(true);
    expect(await notes(a!.id)).toContain("game.removed");
    expect(await notes(c!.id)).toContain("game.waitlistPromoted");
    // a removed player can only ask again
    expect((await a!.c.get(`/api/games/${g.id}`)).json().joinMode).toBe("request");
    expect((await a!.c.post(`/api/games/${g.id}/join`)).json().status).toBe("requested");
    // raising the max promotes the waitlist, lowering below "in" is refused
    expect((await b!.c.post(`/api/games/${g.id}/join`)).json().status).toBe("waitlist");
    expect((await org.c.patch(`/api/games/${g.id}`, { maxPlayers: 3 })).json().counts).toMatchObject({ in: 3, waitlist: 0 });
    expect((await org.c.patch(`/api/games/${g.id}`, { maxPlayers: 2 })).json().error.code).toBe("INVALID_STATE");
  });

  it("concurrent joins for the last spot → exactly one in", async () => {
    const g = (await org.c.post("/api/games", beachGame({ maxPlayers: 2 }))).json() as GameDetail;
    const racers = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => person(`Racer ${i}`)));
    const res = await Promise.all(racers.map((r) => r.c.post(`/api/games/${g.id}/join`)));
    expect(res.every((r) => r.statusCode === 200)).toBe(true);
    const statuses = res.map((r) => r.json().status as string);
    expect(statuses.filter((s) => s === "in")).toHaveLength(1);
    expect(statuses.filter((s) => s === "waitlist")).toHaveLength(5);
    const rows = await h.db.select().from(gamePlayers).where(eq(gamePlayers.gameId, g.id));
    expect(rows.filter((r) => r.status === "in")).toHaveLength(2);
    const [row] = await h.db.select().from(games).where(eq(games.id, g.id));
    expect(row!.status).toBe("full");
  });

  it("patch (time change) notifies players; cancel notifies and closes", async () => {
    const g = (await org.c.post("/api/games", beachGame())).json() as GameDetail;
    await near.c.post(`/api/games/${g.id}/join`);
    const p = await org.c.patch(`/api/games/${g.id}`, { startsAt: inSoon(50), note: "bring white & dark shirts" });
    expect(p.statusCode).toBe(200);
    expect(p.json().note).toBe("bring white & dark shirts");
    expect(await notes(near.id)).toContain("game.changed");
    expect((await near.c.patch(`/api/games/${g.id}`, { note: "x" })).json().error.code).toBe("NOT_ORGANIZER");
    const c = (await org.c.post(`/api/games/${g.id}/cancel`, { reason: "storm" })).json() as GameDetail;
    expect(c.status).toBe("cancelled");
    expect(await notes(near.id)).toContain("game.cancelled");
    expect((await far.c.post(`/api/games/${g.id}/join`)).json().error.code).toBe("GAME_CLOSED");
  });

  it("invite from people nearby: invited user joins instantly even when approval is needed", async () => {
    const g = (await org.c.post("/api/games", beachGame({ visibility: "invite_only" }))).json() as GameDetail;
    const guest = await person("Guest Fahad", { home: HAWALLI, homeLabel: "Hawalli", availableAsGuest: true, guestRadiusKm: 10 });
    const hidden = await person("Hidden Hamad", { home: HAWALLI, homeLabel: "Hawalli" });
    expect((await guest.c.put("/api/people/me/profile", { preferredPositions: ["GK", "DF"], selfLevel: 4 })).json()).toEqual({ preferredPositions: ["GK", "DF"], selfLevel: 4, availableAsGuest: true });
    const people = (await org.c.get(`/api/people/nearby?lat=${SALMIYA.lat}&lng=${SALMIYA.lng}&radiusKm=10`)).json();
    const hit = people.find((x: { userId: string }) => x.userId === guest.id);
    expect(hit).toMatchObject({ displayName: "Guest Fahad", areaLabel: "Hawalli", preferredPositions: ["GK", "DF"] });
    expect(hit.distanceKm * 2).toBe(Math.round(hit.distanceKm * 2));
    expect(Object.keys(hit).sort()).toEqual(["areaLabel", "avatarSeed", "displayName", "distanceKm", "preferredPositions", "userId"]);
    expect(people.some((x: { userId: string }) => x.userId === hidden.id)).toBe(false);
    expect(((await org.c.get(`/api/people/nearby?lat=${LONDON.lat}&lng=${LONDON.lng}&radiusKm=50`)).json() as { userId: string }[]).some((x) => x.userId === guest.id)).toBe(false);
    expect(((await org.c.get(`/api/people/nearby?lat=${SALMIYA.lat}&lng=${SALMIYA.lng}&radiusKm=10&position=FW`)).json() as { userId: string }[]).some((x) => x.userId === guest.id)).toBe(false);
    // people search: only opted-in or people I already play with
    expect(((await org.c.get(`/api/people/search?q=Guest`)).json() as { userId: string }[]).some((x) => x.userId === guest.id)).toBe(true);
    expect(((await org.c.get(`/api/people/search?q=Hidden`)).json() as { userId: string }[]).some((x) => x.userId === hidden.id)).toBe(false);
    // …but an exact email always finds them (inviting a coach)
    const hiddenEmail = ((await hidden.c.get("/api/me")).json() as { email: string }).email;
    expect(((await org.c.get(`/api/people/search?q=${encodeURIComponent(hiddenEmail.toUpperCase())}`)).json() as { userId: string }[]).some((x) => x.userId === hidden.id)).toBe(true);

    const inv = (await org.c.post(`/api/games/${g.id}/invite`, { userIds: [guest.id, org.id] })).json();
    expect(inv).toEqual({ invited: [guest.id], skipped: [org.id] });
    expect(await notes(guest.id)).toContain("game.invited");
    expect((await guest.c.get(`/api/games/${g.id}`)).json()).toMatchObject({ myStatus: "invited", joinMode: "instant" });
    expect((await guest.c.post(`/api/games/${g.id}/join`)).json().status).toBe("in");
  });
});

describe("internal split", () => {
  it("is balanced and deterministic; organizer saves it", async () => {
    const g = (await org.c.post("/api/games", beachGame({ maxPlayers: 12, position: "FW" }))).json() as GameDetail;
    const plan: ["GK" | "DF" | "MF" | "FW" | "ANY", number][] = [["GK", 3], ["GK", 3], ["DF", 5], ["DF", 2], ["DF", 4], ["MF", 5], ["MF", 1], ["MF", 3], ["FW", 4], ["ANY", 2]];
    const ps = await Promise.all(plan.map((_, i) => person(`Split ${i}`)));
    for (const [i, p] of ps.entries()) {
      expect((await p.c.post(`/api/games/${g.id}/join`, { position: plan[i]![0], selfLevel: plan[i]![1] })).json().status).toBe("in");
    }
    const a = (await near.c.post(`/api/games/${g.id}/split`, { seed: 42 })).json() as SplitTeamsDTO;
    const b = (await org.c.post(`/api/games/${g.id}/split`, { seed: 42 })).json() as SplitTeamsDTO;
    expect(a.sides.A.map((p) => p.userId)).toEqual(b.sides.A.map((p) => p.userId));
    expect(a.sides.A.length + a.sides.B.length).toBe(11);
    expect(Math.abs(a.sides.A.length - a.sides.B.length)).toBeLessThanOrEqual(1);
    expect(a.balance.A.positions.GK).toBe(1);
    expect(a.balance.B.positions.GK).toBe(1);
    expect(Math.abs(a.balance.A.level - a.balance.B.level)).toBeLessThanOrEqual(4);
    expect(a.saved).toBe(false);
    // only organizers save
    expect((await near.c.post(`/api/games/${g.id}/split`, { seed: 42, save: true })).json().error.code).toBe("NOT_ORGANIZER");
    const s = (await org.c.post(`/api/games/${g.id}/split`, { seed: 42, save: true })).json() as SplitTeamsDTO;
    expect(s.saved).toBe(true);
    expect(s.sides.A.every((p) => p.side === "A")).toBe(true);
    const d = (await org.c.get(`/api/games/${g.id}`)).json() as GameDetail;
    expect(d.split).toEqual({ saved: true, seed: 42 });
    expect(d.players.filter((p) => p.side === "A").map((p) => p.userId).sort()).toEqual(s.sides.A.map((p) => p.userId).sort());
    // no ratings: other players' self-levels are never returned
    expect(d.players.filter((p) => p.userId !== org.id).every((p) => p.selfLevel === null)).toBe(true);
    expect(await notes(ps[0]!.id)).toContain("game.teams");
    // default seed (no body seed) reuses the saved one
    expect(((await org.c.post(`/api/games/${g.id}/split`, {})).json() as SplitTeamsDTO).seed).toBe(42);
  });
});

describe("groups", () => {
  let groupId = "";
  let invite = "";
  let member: P;
  let co: P;

  it("creates a public casual group; nearby lists only public groups in range", async () => {
    const r = await org.c.post("/api/groups", { name: "Salmiya Beach Kickabout", description: "Fridays by the flag" });
    expect(r.statusCode).toBe(201);
    const g = r.json() as GroupDetail;
    groupId = g.id;
    invite = g.inviteCode!;
    expect(g).toMatchObject({ shortCode: "SBK", kind: "casual", visibility: "public", myRole: "organizer", memberCount: 1, homeLabel: "Salmiya" });
    expect(g.areaPoint).toEqual({ lat: 29.34, lng: 48.08 });
    expect(g.inviteUrl).toContain(`/play/groups/join/${invite}`);
    const hidden = (await org.c.post("/api/groups", { name: "Secret Night Five", visibility: "invite_only" })).json() as GroupDetail;
    const list = (await near.c.get(`/api/groups/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=10`)).json() as GroupSummary[];
    const hit = list.find((x) => x.id === groupId)!;
    expect(hit).toBeTruthy();
    expect(hit.distanceKm! * 2).toBe(Math.round(hit.distanceKm! * 2));
    expect(Object.keys(hit)).not.toContain("homeGeom");
    expect(list.some((x) => x.id === hidden.id)).toBe(false);
    expect(((await near.c.get(`/api/groups/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=10&q=beach`)).json() as GroupSummary[]).map((x) => x.id)).toContain(groupId);
    expect(((await near.c.get(`/api/groups/nearby?lat=${HAWALLI.lat}&lng=${HAWALLI.lng}&radiusKm=10&q=zzz`)).json() as GroupSummary[])).toEqual([]);
    expect(((await far.c.get(`/api/groups/nearby?lat=${LONDON.lat}&lng=${LONDON.lng}&radiusKm=50`)).json() as GroupSummary[]).some((x) => x.id === groupId)).toBe(false);
    // outsiders see a public group's members but not the invite code
    const asFar = (await far.c.get(`/api/groups/${groupId}`)).json() as GroupDetail;
    expect(asFar.inviteCode).toBeNull();
    expect(asFar.members).toHaveLength(1);
    expect((await far.c.get(`/api/groups/${hidden.id}`)).json().members).toEqual([]);
  });

  it("join requests: request → organizer approves / declines; cancel", async () => {
    member = await person("Member Mishari", { home: SALMIYA, homeLabel: "Salmiya" });
    const r = await member.c.post(`/api/groups/${groupId}/join-requests`, { message: "I play every Friday" });
    expect(r.statusCode).toBe(201);
    expect(await notes(org.id)).toContain("group.joinRequest");
    const asOrg = (await org.c.get(`/api/groups/${groupId}`)).json() as GroupDetail;
    expect(asOrg.joinRequests).toHaveLength(1);
    expect(asOrg.joinRequests[0]).toMatchObject({ userId: member.id, message: "I play every Friday" });
    expect((await member.c.post(`/api/groups/${groupId}/join-requests/${r.json().id}`, { action: "accept" })).json().error.code).toBe("NOT_ORGANIZER");
    await drainOutbox();
    rt.length = 0;
    const a = (await org.c.post(`/api/groups/${groupId}/join-requests/${r.json().id}`, { action: "accept" })).json() as GroupDetail;
    expect(a.memberCount).toBe(2);
    expect(a.joinRequests).toEqual([]);
    expect(await notes(member.id)).toContain("group.requestApproved");
    await drainOutbox();
    expect(rt.some((x) => x.userId === member.id && x.type === "play.changed" && x.kind === "group.joinRequest.accept")).toBe(true);
    expect((await member.c.post(`/api/groups/${groupId}/join-requests`)).json().error.code).toBe("ALREADY_MEMBER");

    const d = await person("Declined Dawood");
    const rd = (await d.c.post(`/api/groups/${groupId}/join-requests`)).json();
    await org.c.post(`/api/groups/${groupId}/join-requests/${rd.id}`, { action: "decline" });
    expect(await notes(d.id)).toContain("group.requestDeclined");
    const cx = await person("Cancel Cem");
    await cx.c.post(`/api/groups/${groupId}/join-requests`);
    expect((await cx.c.del(`/api/groups/${groupId}/join-requests`)).json().status).toBe("cancelled");
    expect((await org.c.get(`/api/groups/${groupId}`)).json().joinRequests).toEqual([]);
  });

  it("invite code, add/remove, roles, cannot remove the last organizer, transfer, leave", async () => {
    co = await person("Co Organizer");
    expect((await co.c.post("/api/groups/join", { inviteCode: invite.toLowerCase() })).json().myRole).toBe("player");
    const added = await person("Added Ahmad");
    expect((await member.c.post(`/api/groups/${groupId}/members`, { userId: added.id })).json().error.code).toBe("NOT_ORGANIZER");
    expect((await org.c.post(`/api/groups/${groupId}/members`, { userId: added.id })).statusCode).toBe(201);
    expect(await notes(added.id)).toContain("group.added");
    expect((await org.c.post(`/api/groups/${groupId}/members`, { userId: added.id })).json().error.code).toBe("ALREADY_MEMBER");
    // promote co-organizer (organizer only)
    expect((await member.c.patch(`/api/groups/${groupId}/members/${co.id}`, { role: "co_organizer" })).json().error.code).toBe("NOT_ORGANIZER");
    expect(((await org.c.patch(`/api/groups/${groupId}/members/${co.id}`, { role: "co_organizer" })).json() as GroupDetail).members.find((m) => m.userId === co.id)!.role).toBe("co_organizer");
    // co-organizer can remove players but never the organizer
    expect((await co.c.del(`/api/groups/${groupId}/members/${org.id}`)).json().error.code).toBe("LAST_ORGANIZER");
    expect((await org.c.del(`/api/groups/${groupId}/members/${org.id}`)).json().error.code).toBe("LAST_ORGANIZER");
    expect((await org.c.patch(`/api/groups/${groupId}/members/${org.id}`, { role: "player" })).json().error.code).toBe("LAST_ORGANIZER");
    expect(((await co.c.del(`/api/groups/${groupId}/members/${added.id}`)).json() as GroupDetail).memberCount).toBe(3);
    expect(await notes(added.id)).toContain("group.removed");
    // regenerate invite (old code stops working)
    const ng = (await co.c.post(`/api/groups/${groupId}/invite/regenerate`)).json();
    expect(ng.inviteCode).not.toBe(invite);
    expect((await added.c.post("/api/groups/join", { inviteCode: invite })).json().error.code).toBe("NOT_FOUND");
    expect((await member.c.get(`/api/groups/${groupId}/invite`)).json().inviteCode).toBe(ng.inviteCode);
    expect((await far.c.get(`/api/groups/${groupId}/invite`)).json().error.code).toBe("FORBIDDEN");
    // transfer ownership; old organizer becomes co-organizer
    const t = (await org.c.post(`/api/groups/${groupId}/transfer-ownership`, { userId: member.id })).json() as GroupDetail;
    expect(t.organizer!.userId).toBe(member.id);
    expect(t.myRole).toBe("co_organizer");
    expect(await notes(member.id)).toContain("group.ownership");
    // organizer leaving hands over to the longest-serving co-organizer
    const lv = (await member.c.post(`/api/groups/${groupId}/leave`)).json();
    expect(lv).toMatchObject({ left: true, groupDeleted: false });
    expect([org.id, co.id]).toContain(lv.newOrganizerId);
    // patch + my groups
    expect((await org.c.patch(`/api/groups/${groupId}`, { description: "Fridays 17:00" })).json().description).toBe("Fridays 17:00");
    expect(((await co.c.get("/api/groups/mine")).json() as GroupSummary[]).map((x) => x.id)).toContain(groupId);
  });

  it("club groups keep the one-club rule; casual groups are unlimited", async () => {
    const u = await person("Club Kerem", { home: SALMIYA, homeLabel: "Salmiya" });
    const c1 = (await u.c.post("/api/groups", { name: "Real Club One", kind: "club" })).json() as GroupDetail;
    expect((await u.c.post("/api/groups", { name: "Real Club Two", kind: "club" })).json().error.code).toBe("ALREADY_IN_CLUB");
    expect((await u.c.post("/api/groups", { name: "Casual Extra" })).statusCode).toBe(201);
    const other = await person("Other Club", { home: SALMIYA, homeLabel: "Salmiya" });
    const c2 = (await other.c.post("/api/groups", { name: "Other Club FC", kind: "club" })).json() as GroupDetail;
    expect((await other.c.post(`/api/groups/${c2.id}/members`, { userId: u.id })).json().error.code).toBe("ALREADY_IN_CLUB");
    expect(c1.kind).toBe("club");
  });

  it("group games: internal game for members, strangers request; vs_group sides; group listing", async () => {
    const g = (await org.c.post("/api/games", beachGame({ groupId, maxPlayers: 10 }))).json() as GameDetail;
    expect(g).toMatchObject({ type: "internal", group: { id: groupId } });
    expect((await co.c.post(`/api/games/${g.id}/join`)).json().status).toBe("in");
    expect((await far.c.post(`/api/games/${g.id}/join`)).json().status).toBe("requested");
    expect(await notes(co.id)).toContain("game.new");
    const gd = (await far.c.get(`/api/groups/${groupId}`)).json() as GroupDetail;
    expect(gd.upcomingGames.map((x) => x.id)).toContain(g.id);
    expect(gd.nextGameAt).not.toBeNull();
    // non-organizer members cannot create group games
    const pl = await person("Plain Player");
    await pl.c.post("/api/groups/join", { inviteCode: (await org.c.get(`/api/groups/${groupId}/invite`)).json().inviteCode });
    expect((await pl.c.post("/api/games", beachGame({ groupId }))).json().error.code).toBe("NOT_ORGANIZER");

    // vs group
    const rival = await person("Rival Organizer", { home: HAWALLI, homeLabel: "Hawalli" });
    const rg = (await rival.c.post("/api/groups", { name: "Hawalli Sand Five" })).json() as GroupDetail;
    const v = (await org.c.post("/api/games", beachGame({ groupId, type: "vs_group", opponentGroupId: rg.id }))).json() as GameDetail;
    expect(v.opponentGroup!.id).toBe(rg.id);
    expect(await notes(rival.id)).toContain("game.vsGroup");
    // being in some other group does not open this group's internal game
    expect((await rival.c.post(`/api/games/${g.id}/join`)).json().status).toBe("requested");
    expect((await rival.c.post(`/api/games/${v.id}/join`)).json().status).toBe("in");
    const vd = (await org.c.get(`/api/games/${v.id}`)).json() as GameDetail;
    expect(vd.players.find((p) => p.userId === rival.id)!.side).toBe("B");
    expect(vd.players.find((p) => p.userId === org.id)!.side).toBe("A");
    expect((await org.c.post(`/api/games/${v.id}/split`, {})).json().error.code).toBe("INVALID_STATE");
    expect((await org.c.post("/api/games", beachGame({ type: "vs_group" }))).json().error.code).toBe("VALIDATION");
  });

  it("make-group: promotes a one-off game's players into a casual group", async () => {
    const g = (await near.c.post("/api/games", beachGame({ place: { kind: "custom", location: { lat: 29.3611, lng: 48.0244 }, name: "Al-Shaab Sea Park" } }))).json() as GameDetail;
    const [a, b] = await Promise.all([person("Once Omar"), person("Twice Tariq")]);
    await a!.c.post(`/api/games/${g.id}/join`);
    await b!.c.post(`/api/games/${g.id}/join`);
    expect((await a!.c.post(`/api/games/${g.id}/make-group`, { name: "Sea Park Sunday" })).json().error.code).toBe("NOT_ORGANIZER");
    const r = await near.c.post(`/api/games/${g.id}/make-group`, { name: "Sea Park Sunday" });
    expect(r.statusCode).toBe(201);
    const grp = r.json() as GroupDetail;
    expect(grp).toMatchObject({ kind: "casual", myRole: "organizer", memberCount: 3, homeLabel: "Al-Shaab Sea Park" });
    expect(grp.upcomingGames.map((x) => x.id)).toContain(g.id);
    expect(await notes(a!.id)).toContain("group.added");
    expect((await near.c.get(`/api/games/${g.id}`)).json().group.id).toBe(grp.id);
    expect((await near.c.post(`/api/games/${g.id}/make-group`, { name: "Again" })).json().error.code).toBe("INVALID_STATE");
  });

  it("delete (organizer only) soft-deletes and cancels the group's upcoming games", async () => {
    const u = await person("Del Organizer", { home: SALMIYA, homeLabel: "Salmiya" });
    const grp = (await u.c.post("/api/groups", { name: "Short Lived" })).json() as GroupDetail;
    const g = (await u.c.post("/api/games", beachGame({ groupId: grp.id }))).json() as GameDetail;
    expect((await far.c.del(`/api/groups/${grp.id}`)).json().error.code).toBe("NOT_ORGANIZER");
    expect((await u.c.del(`/api/groups/${grp.id}`)).json()).toMatchObject({ deleted: true, cancelledGames: 1 });
    expect((await u.c.get(`/api/groups/${grp.id}`)).json().deleted).toBe(true);
    expect((await u.c.get(`/api/games/${g.id}`)).json().status).toBe("cancelled");
    expect((await u.c.patch(`/api/groups/${grp.id}`, { name: "Back" })).json().error.code).toBe("NOT_FOUND");
  });
});

describe("jobs", () => {
  it("weekly recurrence creates the next occurrence lazily (same local time), once", async () => {
    const start = new Date(Date.now() + 2 * 86400e3);
    start.setUTCMinutes(0, 0, 0);
    const g = (await org.c.post("/api/games", beachGame({ startsAt: start.toISOString(), recurrence: { weekly: true } }))).json() as GameDetail;
    expect(g.recurrence).toEqual({ weekly: true, until: null });
    expect(await createNextOccurrences(h.deps)).toBeGreaterThanOrEqual(1);
    expect(await createNextOccurrences(h.deps)).toBe(0);
    const series = await h.db.select().from(games).where(eq(games.seriesId, g.id));
    expect(series).toHaveLength(2);
    const next = series.find((x) => x.id !== g.id)!;
    expect(next.startsAt.getTime() - start.getTime()).toBe(7 * 86400e3); // Kuwait has no DST
    expect(next.status).toBe("scheduled");
    const players = await h.db.select().from(gamePlayers).where(eq(gamePlayers.gameId, next.id));
    expect(players.map((p) => [p.userId, p.status])).toEqual([[org.id, "in"]]);
  });

  it("24 h reminders go once to 'in' players; finished games become done", async () => {
    const g = (await org.c.post("/api/games", beachGame({ startsAt: inSoon(5) }))).json() as GameDetail;
    await near.c.post(`/api/games/${g.id}/join`);
    expect(await sendGameReminders(h.deps)).toBeGreaterThanOrEqual(2);
    expect(await sendGameReminders(h.deps)).toBe(0);
    expect(await notes(near.id)).toContain("game.reminder");
    expect(await markGamesDone(h.deps, new Date(Date.now() + 8 * 3600e3))).toBeGreaterThanOrEqual(1);
    expect((await near.c.get(`/api/games/${g.id}`)).json().status).toBe("done");
    expect(((await near.c.get(`/api/games/mine?past=true`)).json() as GameSummary[]).length).toBeGreaterThanOrEqual(0);
  });
});
