// v2 Phase C: ingest a recorded ESPN + TheSportsDB day (no network) through the real ingest pipeline → REST lists.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, leagues, orm, replayRuns, teams } from "@pw/db";
import { createOpenSources, createProviders, DEFAULT_COMPETITIONS } from "@pw/providers";
import type { CompetitionItem, FixtureDetail, FixtureSummary } from "@pw/contracts";
import { IngestWorker } from "../../ingest-worker/src/worker.ts";
import { failingMedia, memoryStorage, recordedOpenFetch } from "../../ingest-worker/test/open-helpers.ts";
import { createHarness, registerUser, type Harness } from "./harness.ts";

const silent = { info: () => {}, warn: () => {}, error: () => {} };
let h: Harness;
let user: Awaited<ReturnType<typeof registerUser>>;

beforeAll(async () => {
  h = await createHarness({ redisDb: 7 });
  user = await registerUser(h.app);
  const rec = recordedOpenFetch("2026-11-29");
  const open = createOpenSources({ db: h.db, fetchImpl: rec.f, competitions: DEFAULT_COMPETITIONS, minGapMs: { thesportsdb: 0 }, sleep: async () => {} });
  const providers = createProviders({ db: h.db, redis: h.redis, config: { primary: "apifootball", keys: {}, trackedLeagueIds: [], featuredLeagueIds: [] } });
  const clock = Date.parse("2026-11-29T17:00:00Z");
  // logo downloads fail → the provider URL is served (fallback path)
  const w = new IngestWorker({ db: h.db, redis: h.redis, providers, log: silent, open, now: () => new Date(clock), logos: { fetchImpl: failingMedia, storage: memoryStorage() } });
  await w.open!.tick();
  await w.open!.drain();
  await w.open!.tick(); // final summaries planned from the boards
  await w.open!.drain();
  await w.logos.idle;
}, 120_000);
afterAll(async () => h.close());

describe("GET /fixtures?date= (recorded 2026-11-29)", () => {
  it("returns ≥ 100 real fixtures with logos and the provider's names", async () => {
    const list = (await user.c.get("/api/fixtures?date=2026-11-29")).json() as FixtureSummary[];
    expect(list.length).toBeGreaterThanOrEqual(100);
    expect(list.every((f) => f.source === "live" && f.competition.priority !== null && f.statusLong)).toBe(true);
    const withLogos = list.filter((f) => f.home.logoUrl && f.away.logoUrl).length;
    expect(withLogos / list.length).toBeGreaterThan(0.85); // recorded: amateur cup sides have no provider logo
    const derby = list.find((f) => f.home.name === "Everton" && f.away.name === "Liverpool")!;
    expect(derby).toMatchObject({ homeGoals: 1, awayGoals: 1, status: "FT", provider: "espn", home: { shortName: "EVE" }, competition: { key: "eng.1", name: "Premier League", country: "England" } });
    expect(derby.home.logoUrl).toMatch(/teamlogos\/soccer\/500\/368\.png$/);
    expect(list.some((f) => f.competition.name === "Kuwait Premier League")).toBe(true);
    // sorted by kick-off
    expect(list.map((f) => f.kickoffUtc)).toEqual([...list.map((f) => f.kickoffUtc)].sort());
  });

  it("filters: competition key(s), tz window, followed=1 (session), replay never mixed in", async () => {
    const pl = (await user.c.get("/api/fixtures?date=2026-11-29&competition=eng.1")).json() as FixtureSummary[];
    expect(pl).toHaveLength(6);
    const two = (await user.c.get("/api/fixtures?date=2026-11-29&competition=eng.1,kuw.1")).json() as FixtureSummary[];
    expect(new Set(two.map((f) => f.competition.key))).toEqual(new Set(["eng.1", "kuw.1"]));
    expect((await user.c.get("/api/fixtures?date=2026-11-29&competition=nope.9")).json()).toEqual([]);
    // Brazil's late kick-offs (≥ 21:00 UTC) belong to Nov 30 in Asia/Kuwait
    const utc = (await user.c.get("/api/fixtures?date=2026-11-29")).json() as FixtureSummary[];
    const kw = (await user.c.get("/api/fixtures?date=2026-11-29&tz=Asia/Kuwait")).json() as FixtureSummary[];
    expect(kw.every((f) => f.kickoffUtc >= "2026-11-28T21:00:00.000Z" && f.kickoffUtc < "2026-11-29T21:00:00.000Z")).toBe(true);
    expect(kw.length).toBeLessThan(utc.length);
    expect((await user.c.get("/api/fixtures?date=2026-11-29&tz=Mars/Base")).statusCode).toBe(400);

    expect((await h.app.inject({ method: "GET", url: "/api/fixtures?date=2026-11-29&followed=1" })).statusCode).toBe(401);
    expect((await user.c.get("/api/fixtures?date=2026-11-29&followed=1")).json()).toEqual([]);
    const [eve] = await h.db.select().from(teams).where(orm.eq(teams.name, "Everton"));
    await user.c.post("/api/follows", { entityType: "team", entityId: eve!.id });
    const [kuw] = await h.db.select().from(leagues).where(orm.eq(leagues.competitionKey, "kuw.1"));
    await user.c.post("/api/follows", { entityType: "league", entityId: kuw!.id });
    const mine = (await user.c.get("/api/fixtures?date=2026-11-29&followed=1")).json() as FixtureSummary[];
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(mine.every((f) => f.home.id === eve!.id || f.away.id === eve!.id || f.competition.key === "kuw.1")).toBe(true);

    // a replay fixture on the same day stays out of default lists and is returned (only) with replay=1
    const [run] = await h.db.insert(replayRuns).values({ kind: "historical", sourceDate: "2016-02-06", speed: 6 }).returning();
    const [lg] = await h.db.select().from(leagues).limit(1);
    await h.db.insert(fixtures).values({
      afFixtureId: 99, source: "replay", replayRunId: run!.id, leagueId: lg!.id, season: 2015, kickoffUtc: new Date("2026-11-29T18:00:00Z"),
      status: "1H", elapsed: 3, homeTeamId: eve!.id, awayTeamId: eve!.id,
    });
    expect(((await user.c.get("/api/fixtures?date=2026-11-29")).json() as FixtureSummary[]).some((f) => f.source === "replay")).toBe(false);
    const rp = (await user.c.get("/api/fixtures?date=2026-11-29&replay=1")).json() as FixtureSummary[];
    expect(rp.map((f) => f.source)).toEqual(["replay"]);
    expect(((await user.c.get("/api/fixtures/live")).json() as FixtureSummary[]).some((f) => f.source === "replay")).toBe(false);
    expect(((await user.c.get("/api/fixtures/live?replay=1")).json() as FixtureSummary[]).map((f) => f.source)).toEqual(["replay"]);
  });

  it("GET /fixtures/:id has events, lineups, stats and head-to-head", async () => {
    const list = (await user.c.get("/api/fixtures?date=2026-11-29&competition=eng.1")).json() as FixtureSummary[];
    const derby = list.find((f) => f.home.name === "Everton")!;
    const d = (await user.c.get(`/api/fixtures/${derby.id}`)).json() as FixtureDetail;
    expect(d.events.filter((e) => e.type === "goal")).toHaveLength(2);
    expect(d.lineups).toHaveLength(2);
    expect(d.lineups[0]!.players.filter((p) => p.starter)).toHaveLength(11);
    expect(d.stats.some((s) => s.key === "ball_possession")).toBe(true);
    expect(d.h2h!.length).toBeGreaterThan(0);
    expect(d.pulse).not.toBeNull();
  });

  it("GET /competitions lists the tracked set by priority with today's counts", async () => {
    const c = (await user.c.get("/api/competitions")).json() as CompetitionItem[];
    expect(c.length).toBe(DEFAULT_COMPETITIONS.length);
    expect(c.map((x) => x.priority)).toEqual([...c.map((x) => x.priority)].sort((a, b) => a! - b!));
    const pl = c.find((x) => x.key === "eng.1")!;
    expect(pl).toMatchObject({ provider: "espn", name: "Premier League", country: "England" });
    expect(pl.id).not.toBeNull();
    expect(c.find((x) => x.key === "kuw.1")).toMatchObject({ provider: "thesportsdb", name: "Kuwait Premier League" });
  });
});
