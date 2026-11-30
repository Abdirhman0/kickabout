import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { fixtureEvents, fixtureLineups, fixtures, ingestSnapshots, leagues, orm, teams } from "@pw/db";
import { createOpenSources, createProviders, DEFAULT_COMPETITIONS, type FetchLike } from "@pw/providers";
import { fixtureDetail, fixturesByDate } from "@pw/providers/readmodel";
import { createRedis } from "@pw/runtime";
import type { EventEnvelope, GoalPayload } from "@pw/contracts";
import { IngestWorker } from "../src/worker.ts";
import { DEFAULT_CADENCE, isHot, planOpenTasks, pollDates, type OpenFixtureState } from "../src/open/cadence.ts";
import { LogoCache } from "../src/logos.ts";
import { failingMedia, memoryStorage, okMedia, recordedOpenFetch } from "./open-helpers.ts";
import { silentLog } from "./helpers.ts";

const comps = DEFAULT_COMPETITIONS.filter((c) => c.key === "eng.1" || c.key === "kuw.1");

describe("open cadence (pure)", () => {
  const now = Date.parse("2026-11-29T16:45:00Z");
  const base = { now, comps, boardAt: new Map<string, number>(), fixtures: new Map<string, OpenFixtureState>(), summaryAt: new Map<string, number>(), ftDone: new Set<string>() };

  it("startup: one board per competition and date (today −1 … +2), today first", () => {
    const t = planOpenTasks(base);
    expect(pollDates(now).map((d) => d.date)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"]);
    expect(t).toHaveLength(8);
    expect(t.every((x) => x.kind === "board" && x.reason === "sweep")).toBe(true);
    expect(t.slice(0, 2).map((x) => x.kind === "board" && x.date)).toEqual(["2026-11-29", "2026-11-29"]);
  });

  it("live / imminent competitions every 30 s (TheSportsDB 120 s), summaries every 60 s, FT summary once, sweep every 10 min", () => {
    const fx = new Map<string, OpenFixtureState>([
      ["espn:1", { provider: "espn", id: "1", compKey: "eng.1", date: "2026-11-29", status: "2H", kickoffMs: now - 60 * 60_000 }],
      ["espn:2", { provider: "espn", id: "2", compKey: "eng.1", date: "2026-11-29", status: "FT", kickoffMs: now - 3 * 3600_000 }],
      ["thesportsdb:9", { provider: "thesportsdb", id: "9", compKey: "kuw.1", date: "2026-11-29", status: "NS", kickoffMs: now + 10 * 60_000 }],
    ]);
    const boardAt = new Map<string, number>();
    for (const c of comps) for (const d of pollDates(now)) boardAt.set(`${c.key}|${d.date}`, now - 35_000);
    const t = planOpenTasks({ ...base, fixtures: fx, boardAt, ftDone: new Set(), summaryAt: new Map([["espn:1", now - 61_000]]) });
    expect(t.map((x) => (x.kind === "board" ? `board ${x.comp.key} ${x.date} ${x.reason}` : `summary ${x.eventId} ${x.reason}`))).toEqual([
      "board eng.1 2026-11-29 live",
      "summary 1 live",
      "summary 2 ft",
    ]);
    // 2 min later the imminent Kuwait match is due too; FT summary done → not planned again
    const t2 = planOpenTasks({ ...base, now: now + 90_000, fixtures: fx, boardAt, ftDone: new Set(["espn:2"]), summaryAt: new Map([["espn:1", now + 60_000]]) });
    expect(t2.map((x) => (x.kind === "board" ? `${x.comp.key} ${x.reason}` : `summary ${x.eventId}`))).toEqual(["eng.1 live", "kuw.1 live"]);
    // 10 min after the last sweep, today's and tomorrow's boards are swept; yesterday (30 min) and +2 (60 min) are not
    const t3 = planOpenTasks({ ...base, now: now + 10 * 60_000, boardAt: new Map([...boardAt].map(([k]) => [k, now])) });
    expect(t3.map((x) => x.kind === "board" && `${x.comp.key} ${x.date}`).sort()).toEqual(["eng.1 2026-11-29", "eng.1 2026-11-30", "kuw.1 2026-11-29", "kuw.1 2026-11-30"]);
    // pending tasks are never planned twice
    expect(planOpenTasks({ ...base, pending: new Set(planOpenTasks(base).map((x) => `board|${x.kind === "board" ? `${x.comp.key}|${x.date}` : ""}`)) })).toEqual([]);
  });

  it("a match stuck 'live' for > 4 h is not hot any more", () => {
    expect(isHot({ provider: "thesportsdb", id: "x", compKey: "kuw.1", date: "", status: "2H", kickoffMs: now - 5 * 3600_000 }, now)).toBe(false);
    expect(isHot({ provider: "espn", id: "x", compKey: "eng.1", date: "", status: "NS", kickoffMs: now + DEFAULT_CADENCE.imminentMs + 1 }, now)).toBe(false);
  });
});

describe("open ingest pipeline (recorded ESPN + TheSportsDB day, no network)", () => {
  let t: TestDb;
  let redis: Redis;
  let worker: IngestWorker;
  let clock = Date.parse("2026-11-29T16:45:00Z");
  let goalTick = false;
  const store = memoryStorage();

  /** second live tick: Arsenal score a goal in the 52nd minute (recorded board shape, score patched) */
  const patch = (u: URL, body: unknown) => {
    if (!goalTick || !u.pathname.endsWith("/eng.1/scoreboard")) return body;
    const b = structuredClone(body) as { events: { id: string; competitions: { competitors: { homeAway: string; score: string; team: { id: string } }[]; status: { displayClock: string; type: { name: string; state: string } }; details: unknown[] }[] }[] };
    const ev = b.events.find((e) => e.id === "401878753")!;
    const c = ev.competitions[0]!;
    const home = c.competitors.find((x) => x.homeAway === "home")!;
    home.score = "2";
    c.status = { ...c.status, displayClock: "52'", type: { ...c.status.type, name: "STATUS_SECOND_HALF", state: "in" } };
    c.details = [
      ...c.details,
      { type: { id: "70", text: "Goal" }, clock: { value: 3100, displayValue: "52'" }, team: { id: home.team.id }, scoringPlay: true, athletesInvolved: [{ id: "4321", displayName: "Bukayo Saka" }] },
    ];
    return b;
  };
  const rec = recordedOpenFetch("2026-11-29", patch);

  beforeAll(async () => {
    t = await createTestDb("pwopen");
    const url = (process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, "");
    redis = createRedis(url, { db: 6 });
    await redis.flushdb();
    const open = createOpenSources({ db: t.db, fetchImpl: rec.f, competitions: comps, minGapMs: { thesportsdb: 0 }, sleep: async () => {} });
    const providers = createProviders({ db: t.db, redis, config: { primary: "apifootball", keys: {}, trackedLeagueIds: [39], featuredLeagueIds: [39] } });
    worker = new IngestWorker({ db: t.db, redis, providers, log: silentLog, open, now: () => new Date(clock), logos: { fetchImpl: okMedia, storage: store } });
  });
  afterAll(async () => {
    redis.disconnect();
    await t.drop();
  });

  it("startup sweep ingests the recorded day with provider names, abbreviations, colours, logos", async () => {
    const tasks = await worker.open!.tick();
    expect(tasks.filter((x) => x.kind === "board")).toHaveLength(8);
    await worker.open!.drain();
    // FT / live summaries planned from the boards
    await worker.open!.tick();
    await worker.open!.drain();
    await worker.logos.idle;
    const rows = await t.db.select().from(fixtures).where(orm.eq(fixtures.provider, "espn"));
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.afFixtureId === null && r.source === "live" && r.providerFixtureId)).toBe(true);
    const kuw = await t.db.select().from(fixtures).where(orm.eq(fixtures.provider, "thesportsdb"));
    expect(kuw.length).toBeGreaterThan(0);
    const [eve] = await t.db.select().from(teams).where(orm.eq(teams.name, "Everton"));
    expect(eve).toMatchObject({ shortName: "EVE", primaryColor: "#0606FA", secondaryColor: "#FFFFFF" });
    expect(eve!.logoUrl).toMatch(/teamlogos\/soccer\/500\/368\.png$/);
    expect(eve!.logoKey).toBe("logos/espn/368.png");
    expect(store.objects.has("logos/espn/league-eng.1.png")).toBe(true);
    const [pl] = await t.db.select().from(leagues).where(orm.eq(leagues.competitionKey, "eng.1"));
    expect(pl).toMatchObject({ name: "Premier League", priority: 20, countryName: "England" });
    // FT summary → lineups + h2h + subs; marker in Redis
    const derby = rows.find((r) => r.providerFixtureId === "401879229")!;
    expect(await t.db.select().from(fixtureLineups).where(orm.eq(fixtureLineups.fixtureId, derby.id))).toHaveLength(2);
    expect(await redis.hget("open:ftdone", "espn:401879229")).not.toBeNull();
    const d = (await fixtureDetail(t.db, derby.id))!;
    expect(d.h2h!.length).toBeGreaterThan(0);
    expect(d.events.some((e) => e.type === "subst")).toBe(true);
    expect(d.competition).toMatchObject({ key: "eng.1", priority: 20, country: "England" });
    // raw responses cached (change-only)
    const snaps = await t.db.select().from(ingestSnapshots).where(orm.eq(ingestSnapshots.provider, "espn"));
    expect(snaps.length).toBeGreaterThan(0);
  });

  it("live tick 30 s later re-fetches only the live board and emits goal.scored with the scorer", async () => {
    clock += 31_000;
    goalTick = true;
    const before = worker.open!.emitted.length;
    const tasks = await worker.open!.tick();
    expect(tasks.map((x) => (x.kind === "board" ? `${x.comp.key} ${x.date} ${x.reason}` : x.reason))).toEqual(["eng.1 2026-11-29 live"]);
    await worker.open!.drain();
    const out = worker.open!.emitted.slice(before) as EventEnvelope<GoalPayload>[];
    const goals = out.filter((e) => e.type === "goal.scored");
    expect(goals).toHaveLength(1);
    expect(goals[0]!.payload).toMatchObject({ homeGoals: 2, awayGoals: 1, scorer: "Bukayo Saka", minute: 52, homeShort: "ARS" });
    expect(goals[0]!.source).toBe("live");
    const [f] = await t.db.select().from(fixtures).where(orm.eq(fixtures.providerFixtureId, "401878753"));
    expect(f).toMatchObject({ status: "2H", homeGoals: 2, minuteLabel: "52'" });
    // seqs contiguous for the fixture
    const seqs = out.filter((e) => e.entityId === f!.id).map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("a VAR-cancelled goal: held for one scoreboard read (no flicker), removed once a second fresh read confirms", async () => {
    clock += 31_000;
    goalTick = false; // provider back to 1-1 without the 52' goal
    await worker.open!.tick();
    await worker.open!.drain();
    const [held] = await t.db.select().from(fixtures).where(orm.eq(fixtures.providerFixtureId, "401878753"));
    expect(held!.homeGoals).toBe(2); // one lower reading could be a lagging response → score kept
    clock += 31_000;
    await worker.open!.tick();
    await worker.open!.drain();
    const [f] = await t.db.select().from(fixtures).where(orm.eq(fixtures.providerFixtureId, "401878753"));
    const goals = await t.db.select().from(fixtureEvents).where(orm.and(orm.eq(fixtureEvents.fixtureId, f!.id), orm.eq(fixtureEvents.type, "goal")));
    expect(goals.map((g) => g.playerName)).not.toContain("Bukayo Saka");
    expect(f!.homeGoals).toBe(1);
  });

  it("read model: date list grouped-ready with competition priority and logos", async () => {
    const list = await fixturesByDate(t.db, { date: "2026-11-29" });
    expect(list.length).toBeGreaterThanOrEqual(7);
    expect(list.every((x) => x.source === "live" && x.competition.priority !== null)).toBe(true);
    const espn = list.filter((x) => x.provider === "espn");
    expect(espn.every((x) => x.home.logoUrl && x.away.logoUrl && x.competition.logoUrl)).toBe(true);
    // Kuwait in Asia/Kuwait: the date window shifts by 3 h
    const kw = await fixturesByDate(t.db, { date: "2026-11-29", tz: "Asia/Kuwait", leagueIds: [list.find((x) => x.competition.key === "kuw.1")!.competition.id] });
    expect(kw.every((x) => x.competition.name === "Kuwait Premier League")).toBe(true);
  });

  it("old open snapshots are pruned (keep N days)", async () => {
    await t.db.insert(ingestSnapshots).values({ provider: "espn", endpoint: "/x/scoreboard", params: {}, httpStatus: 200, body: {}, fetchedAt: new Date(clock - 5 * 86400e3) });
    await t.db.insert(ingestSnapshots).values({ provider: "apifootball", endpoint: "/fixtures", params: {}, httpStatus: 200, body: {}, fetchedAt: new Date(clock - 5 * 86400e3) });
    expect(await worker.open!.prune(clock)).toBe(1);
    expect(await t.db.select().from(ingestSnapshots).where(orm.eq(ingestSnapshots.provider, "apifootball"))).toHaveLength(1);
  });
});

describe("logo cache fallback", () => {
  let t: TestDb;
  let redis: Redis;
  beforeAll(async () => {
    t = await createTestDb("pwlogo");
    redis = createRedis((process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, ""), { db: 6 });
  });
  afterAll(async () => {
    redis.disconnect();
    await t.drop();
  });

  it("failed download keeps the provider URL (served as fallback); a badge search fills teams without logo", async () => {
    const [tm] = await t.db.insert(teams).values({ name: "Les Ulis", shortName: "ULS", logoUrl: "https://cdn.example.test/368.png" }).returning();
    const [nl] = await t.db.insert(teams).values({ name: "Nobody FC", shortName: "NOB" }).returning();
    const store = memoryStorage();
    const searched: string[] = [];
    const c = new LogoCache(t.db, redis, false, silentLog, {
      fetchImpl: failingMedia as FetchLike, storage: store,
      searchBadge: async (name) => (searched.push(name), name === "Nobody FC" ? { id: "77", badge: "https://badges.example.test/77.png" } : null),
    });
    c.enqueue("team", "espn", "368", tm!.id, tm!.logoUrl!);
    c.enqueueSearch(nl!.id, "Nobody FC", "France");
    await c.idle;
    const [a] = await t.db.select().from(teams).where(orm.eq(teams.id, tm!.id));
    expect(a).toMatchObject({ logoKey: null, logoUrl: "https://cdn.example.test/368.png" });
    const [b] = await t.db.select().from(teams).where(orm.eq(teams.id, nl!.id));
    expect(b!.logoUrl).toBe("https://badges.example.test/77.png");
    expect(searched).toEqual(["Nobody FC"]);
    expect(store.objects.size).toBe(0);
    // statsbomb never downloads; API-Football only with a key (enabled=false here)
    c.enqueue("team", "apifootball", "1", tm!.id, "https://x.test/1.png");
    await c.idle;
    expect(c.stats.downloaded).toBe(0);
  });
});
