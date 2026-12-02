// Game-day tools: "need a player" posts (who is alerted, caps, one open post, rate limit), live score (window, rights,
// undo, finish → confirmed stats on the card) and the weekly RSVP job + answers.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { NEED_MAX_RECIPIENTS, NEED_POSTS_PER_HOUR, type GameDetail, type GameLiveDTO, type NeededGameDTO, type PlayerCardDTO } from "@pw/contracts";
import { gameLive, gameLiveEvents, gamePlayers, gamePlayerStats, games, notifications, userBlocks, users } from "@pw/db";
import { finishStaleLive } from "../src/modules/games/live-score.ts";
import { sendWeeklyRsvps } from "../src/modules/games/rsvp.ts";
import { createHarness, type Harness } from "./harness.ts";
import { BEACH, hoursFromNow, quickGame, registerUser, type U } from "./people.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 21 });
});
afterAll(async () => {
  await h?.close();
});

const kinds = async (u: U, kind: string) => (await h.db.select().from(notifications).where(and(eq(notifications.userId, u.me.id), eq(notifications.kind, kind)))).length;
const FAR = { lat: 25.2048, lng: 55.2708 };
async function guest(home = BEACH, available = true) {
  const u = await registerUser(h.app);
  await u.c.patch("/api/me", { home, homeLabel: "Home", availableAsGuest: available, guestRadiusKm: 10 });
  return u;
}

describe("need a player", () => {
  it("alerts nearby available guests only, once; one open post; join via the normal flow; close", async () => {
    const org = await registerUser(h.app);
    const player = await registerUser(h.app);
    const near = await guest();
    const far = await guest(FAR);
    const blocked = await guest();
    const busy = await guest(BEACH, false);
    const already = await guest();
    await h.db.insert(userBlocks).values({ blockerId: blocked.me.id, blockedId: org.me.id });
    const g = await quickGame(h, { startsAt: hoursFromNow(3), players: [player, already], organizer: org });

    expect((await player.c.post(`/api/games/${g}/need`, { count: 1 })).json().error.code).toBe("NOT_ORGANIZER");
    expect((await org.c.post(`/api/games/${g}/need`, { count: 11 })).statusCode).toBe(400);
    const res = await org.c.post(`/api/games/${g}/need`, { positions: ["GK"], count: 2, note: "Keeper please" });
    expect(res.statusCode).toBe(201);
    const d = res.json() as GameDetail;
    expect(d.need).toMatchObject({ positions: ["GK"], count: 2, note: "Keeper please", notified: 1 });
    expect(d.need!.expiresAt).toBe(d.startsAt);
    expect(await kinds(near, "game.playersNeeded")).toBe(1);
    for (const u of [far, blocked, busy, already]) expect(await kinds(u, "game.playersNeeded")).toBe(0);
    expect((await org.c.post(`/api/games/${g}/need`, { count: 1 })).json().error.code).toBe("CONFLICT");

    // the strip + one-tap join (normal join rules)
    const strip = (await near.c.get("/api/games/needed")).json() as NeededGameDTO[];
    expect(strip.map((x) => x.id)).toEqual([g]);
    expect((await far.c.get("/api/games/needed")).json()).toEqual([]);
    expect((await near.c.post(`/api/games/${g}/join`)).json().status).toBe("in");
    expect((await near.c.get("/api/games/needed")).json()).toEqual([]);

    // close, then repost: earlier recipients are not alerted again
    expect((await player.c.del(`/api/games/${g}/need`)).json().error.code).toBe("NOT_ORGANIZER");
    expect(((await org.c.del(`/api/games/${g}/need`)).json() as GameDetail).need).toBeNull();
    expect((await org.c.del(`/api/games/${g}/need`)).json().error.code).toBe("NOT_FOUND");
    const late = await guest();
    const again = (await org.c.post(`/api/games/${g}/need`, { count: 1 })).json() as GameDetail;
    expect(again.need!.notified).toBe(1);
    expect(await kinds(late, "game.playersNeeded")).toBe(1);
    expect(await kinds(near, "game.playersNeeded")).toBe(1);
  });

  it("caps recipients, refuses full or started games, rate-limits posts", async () => {
    const org = await registerUser(h.app);
    await h.db.insert(users).values(
      Array.from({ length: NEED_MAX_RECIPIENTS + 5 }, (_, i) => ({
        email: `guest${Date.now()}${i}@test.local`, passwordHash: "x", displayName: `Guest ${i}`, homeGeom: BEACH, availableAsGuest: true, guestRadiusKm: 10,
      })),
    );
    const g = await quickGame(h, { startsAt: hoursFromNow(3), players: [], organizer: org });
    expect(((await org.c.post(`/api/games/${g}/need`, { count: 3 })).json() as GameDetail).need!.notified).toBe(NEED_MAX_RECIPIENTS);

    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const full = await quickGame(h, { startsAt: hoursFromNow(3), players: [a, b], organizer: org, maxPlayers: 2 });
    expect((await org.c.post(`/api/games/${full}/need`, {})).json().error.code).toBe("GAME_FULL");
    const started = await quickGame(h, { startsAt: hoursFromNow(-0.2), players: [], organizer: org });
    expect((await org.c.post(`/api/games/${started}/need`, {})).json().error.code).toBe("GAME_CLOSED");

    const m = await registerUser(h.app);
    const mg = await quickGame(h, { startsAt: hoursFromNow(5), players: [], organizer: m });
    for (let i = 0; i < NEED_POSTS_PER_HOUR; i++) {
      expect((await m.c.post(`/api/games/${mg}/need`, {})).statusCode).toBe(201);
      await m.c.del(`/api/games/${mg}/need`);
    }
    expect((await m.c.post(`/api/games/${mg}/need`, {})).json().error.code).toBe("RATE_LIMITED");
  });
});

describe("live score", () => {
  it("manager scores during the window, undo, finish feeds confirmed stats", async () => {
    const org = await registerUser(h.app);
    const a = await registerUser(h.app, { displayName: "Ali" });
    const b = await registerUser(h.app, { displayName: "Badr" });
    const outsider = await registerUser(h.app);
    const future = await quickGame(h, { startsAt: hoursFromNow(2), players: [a, b], organizer: org });
    expect((await org.c.post(`/api/games/${future}/live/start`)).json().error.code).toBe("INVALID_STATE");

    const g = await quickGame(h, { startsAt: hoursFromNow(-0.5), players: [a, b], organizer: org });
    expect((await a.c.post(`/api/games/${g}/live/start`)).json().error.code).toBe("NOT_ORGANIZER");
    expect((await org.c.post(`/api/games/${g}/live/goals`, { side: "A" })).json().error.code).toBe("INVALID_STATE");
    const started = (await org.c.post(`/api/games/${g}/live/start`)).json() as GameLiveDTO;
    expect(started).toMatchObject({ status: "live", window: true, canManage: true, score: { A: 0, B: 0 } });
    expect(started.players).toHaveLength(2);

    expect((await org.c.post(`/api/games/${g}/live/goals`, { side: "A", scorerUserId: outsider.me.id })).json().error.code).toBe("VALIDATION");
    expect((await org.c.post(`/api/games/${g}/live/goals`, { side: "A", scorerUserId: a.me.id, assistUserId: a.me.id })).statusCode).toBe(400);
    expect((await a.c.post(`/api/games/${g}/live/goals`, { side: "A", scorerUserId: a.me.id })).json().error.code).toBe("NOT_ORGANIZER");
    await org.c.post(`/api/games/${g}/live/goals`, { side: "A", scorerUserId: a.me.id, assistUserId: b.me.id });
    await org.c.post(`/api/games/${g}/live/goals`, { side: "A", scorerUserId: a.me.id });
    await org.c.post(`/api/games/${g}/live/goals`, { side: "B", scorerUserId: b.me.id });
    const seen = (await outsider.c.get(`/api/games/${g}/live`)).json() as GameLiveDTO;
    expect(seen).toMatchObject({ status: "live", canManage: false, score: { A: 2, B: 1 } });
    expect(seen.events[0]!.scorer!.displayName).toBe("Badr");

    const undone = (await org.c.del(`/api/games/${g}/live/goals/last`)).json() as GameLiveDTO;
    expect(undone.score).toEqual({ A: 2, B: 0 });
    const fin = (await org.c.post(`/api/games/${g}/live/finish`)).json() as GameLiveDTO;
    expect(fin.status).toBe("finished");
    expect((await org.c.post(`/api/games/${g}/live/goals`, { side: "B" })).json().error.code).toBe("INVALID_STATE");
    expect((await org.c.post(`/api/games/${g}/live/start`)).json().error.code).toBe("INVALID_STATE");

    const rows = await h.db.select().from(gamePlayerStats).where(eq(gamePlayerStats.gameId, g));
    expect(rows.find((r) => r.userId === a.me.id)).toMatchObject({ goals: 2, assists: 0, status: "confirmed" });
    expect(rows.find((r) => r.userId === b.me.id)).toMatchObject({ goals: 0, assists: 1, status: "confirmed" });
    await h.db.update(games).set({ status: "done" }).where(eq(games.id, g));
    expect(((await outsider.c.get(`/api/people/${a.me.id}/card`)).json() as PlayerCardDTO).career).toMatchObject({ games: 1, goals: 2 });
  });

  it("a session left open is finished by the job after the window", async () => {
    const org = await registerUser(h.app);
    const a = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(-3), players: [a], organizer: org });
    await h.db.insert(gameLive).values({ gameId: g, startedBy: org.me.id });
    await h.db.insert(gameLiveEvents).values({ gameId: g, side: "A", scorerUserId: a.me.id });
    expect(await finishStaleLive(h.db)).toBeGreaterThanOrEqual(1);
    const [s] = await h.db.select().from(gamePlayerStats).where(and(eq(gamePlayerStats.gameId, g), eq(gamePlayerStats.userId, a.me.id)));
    expect(s).toMatchObject({ goals: 1, status: "confirmed" });
  });
});

describe("weekly RSVP", () => {
  it("asks last week's regulars 48 h ahead once; In joins, Out declines; organizers see the numbers", async () => {
    const org = await registerUser(h.app);
    const [a, b, c, d, outsider] = await Promise.all([1, 2, 3, 4, 5].map(() => registerUser(h.app)));
    await d!.c.patch("/api/me", { prefs: { weeklyRsvp: false } });
    expect(((await d!.c.get("/api/me")).json() as { prefs: Record<string, boolean> }).prefs.weeklyRsvp).toBe(false);
    const prev = await quickGame(h, { startsAt: hoursFromNow(-7 * 24 + 40), status: "done", players: [a!, b!, c!, d!], organizer: org });
    const next = await quickGame(h, { startsAt: hoursFromNow(40), players: [c!], organizer: org });
    const lone = await quickGame(h, { startsAt: hoursFromNow(30), players: [a!], organizer: org }); // not a series
    await h.db.update(games).set({ seriesId: prev, recurrence: "weekly" }).where(eq(games.id, prev));
    await h.db.update(games).set({ seriesId: prev, recurrence: "weekly" }).where(eq(games.id, next));
    void lone;

    expect(await sendWeeklyRsvps(h.deps)).toBe(3); // a, b, d (c is already in)
    expect(await sendWeeklyRsvps(h.deps)).toBe(0);
    expect(await kinds(a!, "game.rsvp")).toBe(1);
    expect(await kinds(c!, "game.rsvp")).toBe(0);
    expect(await kinds(d!, "game.rsvp")).toBe(0); // switched off, still counted as asked

    expect((await outsider!.c.post(`/api/games/${next}/rsvp`, { answer: "in" })).json().error.code).toBe("NOT_FOUND");
    expect(((await a!.c.get(`/api/games/${next}`)).json() as GameDetail).rsvp).toEqual({ counts: null, mine: "pending" });
    const ain = (await a!.c.post(`/api/games/${next}/rsvp`, { answer: "in" })).json() as GameDetail;
    expect(ain.myStatus).toBe("in");
    expect(ain.rsvp!.mine).toBe("in");
    const bout = (await b!.c.post(`/api/games/${next}/rsvp`, { answer: "out" })).json() as GameDetail;
    expect(bout.myStatus).toBe("declined");
    expect(bout.rsvp!.mine).toBe("out");
    const [row] = await h.db.select().from(gamePlayers).where(and(eq(gamePlayers.gameId, next), eq(gamePlayers.userId, b!.me.id)));
    expect(row!.status).toBe("declined");

    const seen = (await org.c.get(`/api/games/${next}`)).json() as GameDetail;
    expect(seen.rsvp!.counts).toEqual({ asked: 4, in: 2, out: 1, noReply: 1 });
    expect(((await outsider!.c.get(`/api/games/${next}`)).json() as GameDetail).rsvp).toBeNull();

    // changing your mind: in → out leaves the game
    const aout = (await a!.c.post(`/api/games/${next}/rsvp`, { answer: "out" })).json() as GameDetail;
    expect(aout.myStatus).toBe("left");
    expect(((await org.c.get(`/api/games/${next}`)).json() as GameDetail).rsvp!.counts).toEqual({ asked: 4, in: 1, out: 2, noReply: 1 });
  });
});
