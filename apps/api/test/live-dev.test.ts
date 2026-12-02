import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apiBudgetLedger, fixtures, leagues, orm, pushSubscriptions, replayRuns, teams, users } from "@pw/db";
import { createHarness, registerUser, type Harness } from "./harness.ts";

let h: Harness;
let admin: Awaited<ReturnType<typeof registerUser>>;
let player: Awaited<ReturnType<typeof registerUser>>;

beforeAll(async () => {
  h = await createHarness({ redisDb: 18 });
  admin = await registerUser(h.app);
  player = await registerUser(h.app);
  await h.db.update(users).set({ role: "admin" }).where(orm.eq(users.id, admin.me.id));
});
afterAll(async () => h.close());

describe("live routes", () => {
  it("fixtures: live list, by date, detail, pulse", async () => {
    expect((await player.c.get("/api/fixtures/live")).json()).toEqual([]);
    const [lg] = await h.db.insert(leagues).values({ name: "Premier League", afLeagueId: 39 }).returning();
    const [a] = await h.db.insert(teams).values({ name: "Alpha", shortName: "ALP" }).returning();
    const ko = new Date(Date.now() - 3600e3); // live rows older than 4 h are dropped from /fixtures/live (v2 guard)
    const day = ko.toISOString().slice(0, 10);
    const [b] = await h.db.insert(teams).values({ name: "Beta", shortName: "BET" }).returning();
    const [f] = await h.db
      .insert(fixtures)
      .values({ afFixtureId: 1, source: "live", leagueId: lg!.id, season: 2026, kickoffUtc: ko, status: "2H", elapsed: 70, homeTeamId: a!.id, awayTeamId: b!.id, homeGoals: 1, awayGoals: 0, geom: { lat: 51.5, lng: -0.1 }, geoPrecision: "city" })
      .returning();
    const live = (await player.c.get("/api/fixtures/live")).json();
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ id: f!.id, source: "live", replayRunId: null, status: "2H", home: { shortName: "ALP" }, geo: { lat: 51.5, lng: -0.1, precision: "city" } });
    expect((await player.c.get(`/api/fixtures?date=${day}`)).json()).toHaveLength(1);
    expect((await player.c.get(`/api/fixtures?date=${day}&leagueId=${b!.id}`)).json()).toHaveLength(0);
    const d = (await player.c.get(`/api/fixtures/${f!.id}`)).json();
    expect(d).toMatchObject({ id: f!.id, season: 2026, events: [], stats: [], lineups: [], pulse: null, simSourceId: null });
    expect((await player.c.get(`/api/fixtures/${f!.id}/pulse`)).json()).toMatchObject({ approximate: true, samples: [], momentum: [] });
    expect((await player.c.get("/api/fixtures/00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
    expect((await player.c.get("/api/fixtures/not-a-uuid")).statusCode).toBe(400);
  });

  it("follows CRUD (validated targets)", async () => {
    const [t] = await h.db.select().from(teams).limit(1);
    expect((await player.c.post("/api/follows", { entityType: "team", entityId: "00000000-0000-4000-8000-000000000000" })).statusCode).toBe(404);
    const r = await player.c.post("/api/follows", { entityType: "team", entityId: t!.id });
    expect(r.statusCode).toBe(201);
    expect((await player.c.post("/api/follows", { entityType: "team", entityId: t!.id })).statusCode).toBe(201); // idempotent
    const list = (await player.c.get("/api/follows")).json();
    expect(list).toEqual([expect.objectContaining({ entityType: "team", entityId: t!.id, label: t!.name, shortLabel: t!.shortName })]);
    expect((await player.c.del("/api/follows", { entityType: "team", entityId: t!.id })).statusCode).toBe(204);
    expect((await player.c.get("/api/follows")).json()).toEqual([]);
    expect((await h.app.inject({ method: "GET", url: "/api/follows" })).statusCode).toBe(401);
  });

  it("push subscribe / unsubscribe", async () => {
    const sub = { endpoint: "https://push.example.test/abc", keys: { p256dh: "p", auth: "a" } };
    expect((await player.c.post("/api/push/subscribe", sub)).statusCode).toBe(201);
    expect((await player.c.post("/api/push/subscribe", sub)).statusCode).toBe(201);
    expect(await h.db.select().from(pushSubscriptions)).toHaveLength(1);
    expect((await player.c.del("/api/push/subscribe", { endpoint: sub.endpoint })).statusCode).toBe(204);
    expect(await h.db.select().from(pushSubscriptions)).toHaveLength(0);
  });
});

describe("dev routes", () => {
  it("admin only", async () => {
    expect((await player.c.get("/api/dev/budget")).statusCode).toBe(403);
    const r = await admin.c.get("/api/dev/budget");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ totalLimit: 100, totalUsed: 0, providerConfigured: false, replay: null });
    expect(r.json().pools.map((p: { pool: string; limit: number }) => [p.pool, p.limit])).toEqual([
      ["auto_reference", 5],
      ["auto_live", 70],
      ["manual", 25],
    ]);
  });

  it("fetch refuses without a key (no calls)", async () => {
    const r = await admin.c.post("/api/dev/fetch", { kind: "live", params: {} });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe("UNAVAILABLE");
  });

  it("showcase window reserves and releases calls", async () => {
    const r = await admin.c.post("/api/dev/showcase", { startUtc: new Date(Date.now() + 3600e3).toISOString(), durationMin: 15 });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ reserveCalls: 40, status: "scheduled" });
    let [row] = await h.db.select().from(apiBudgetLedger).where(orm.eq(apiBudgetLedger.pool, "auto_live"));
    expect(row!.reserved).toBe(40);
    expect((await admin.c.get("/api/dev/budget")).json().showcase).toMatchObject({ id: r.json().id, reserveCalls: 40 });
    expect((await admin.c.del(`/api/dev/showcase/${r.json().id}`)).statusCode).toBe(204);
    [row] = await h.db.select().from(apiBudgetLedger).where(orm.eq(apiBudgetLedger.pool, "auto_live"));
    expect(row!.reserved).toBe(0);
  });

  it("historical replay from the offline bundle (zero provider calls)", async () => {
    expect((await admin.c.get("/api/dev/replay/sources")).json()).toMatchObject({ historicalDates: expect.arrayContaining(["2016-02-06"]), providerConfigured: false });
    expect((await admin.c.post("/api/dev/replay/historical", { date: "2016-02-06", speed: 7 })).statusCode).toBe(400);
    const r = await admin.c.post("/api/dev/replay/historical", { date: "2016-02-06" });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ kind: "historical", speed: 6, fixtures: 20, source: "bundle" });
    const r2 = await admin.c.post("/api/dev/replay", { kind: "historical", date: "2016-02-06", speed: 60 });
    expect(r2.statusCode).toBe(201);
    const runs = await h.db.select().from(replayRuns);
    expect(runs.find((x) => x.id === r.json().runId)!.status).toBe("stopped"); // one replay at a time
    expect((await admin.c.get("/api/dev/budget")).json().replay).toMatchObject({ id: r2.json().runId, speed: 60, sourceDate: "2016-02-06" });
    expect((await admin.c.del(`/api/dev/replay/${r2.json().runId}`)).statusCode).toBe(204);
    expect((await admin.c.del(`/api/dev/replay/${r2.json().runId}`)).statusCode).toBe(404);
    expect((await admin.c.post("/api/dev/replay/historical", { date: "1999-01-01" })).statusCode).toBe(404);
    expect((await admin.c.post("/api/dev/replay", { kind: "recorded", date: "2026-01-01", speed: 6 })).statusCode).toBe(404);
  });

  it("DEV_TOOLS off: fetch/showcase blocked, live demo (replay) still works for admins only", async () => {
    h.deps.config.devTools = false;
    const r = await admin.c.post("/api/dev/fetch", { kind: "scores", params: {} });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe("DEV_TOOLS_DISABLED");
    expect((await admin.c.get("/api/dev/budget")).statusCode).toBe(200);
    expect((await player.c.get("/api/dev/replay/sources")).statusCode).toBe(403);
    const run = await admin.c.post("/api/dev/replay", { kind: "historical", date: "2016-02-06", speed: 60 });
    expect(run.statusCode).toBe(201);
    expect((await admin.c.del(`/api/dev/replay/${run.json().runId}`)).statusCode).toBe(204);
    h.deps.config.devTools = true;
  });

  it("media proxy only serves public prefixes", async () => {
    expect((await player.c.get("/api/media/uploads/secret.png")).statusCode).toBe(404);
    expect((await player.c.get("/api/media/logos/../uploads/x.png")).statusCode).toBe(404);
  });
});
