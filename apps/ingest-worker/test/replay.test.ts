import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { apiCallsLog, fixtureEvents, fixtures, fixtureStatSamples, orm, replayRuns } from "@pw/db";
import { createProviders, loadHistoricalBundle, startReplayRun } from "@pw/providers";
import { fixturePulse, liveSummaries } from "@pw/providers/readmodel";
import { createRedis } from "@pw/runtime";
import type { EventEnvelope, GoalPayload } from "@pw/contracts";
import { IngestWorker } from "../src/worker.ts";
import { HT_MATCH_SEC, stateAt, synthesize } from "../src/replay/timeline.ts";
import { scriptedFetch, silentLog } from "./helpers.ts";

const DATE = "2016-02-06";
const SUBSET = [3825760, 3754290, 3754316, 3900624, 3754127, 3825763]; // ES/EN/FR, 20 goals

describe("timeline synthesis", () => {
  const bundle = loadHistoricalBundle(DATE)!;
  it("bundle has ≥ 6 fixtures in ≥ 3 countries with venue coordinates", () => {
    expect(bundle.fixtures.length).toBeGreaterThanOrEqual(6);
    expect(new Set(bundle.fixtures.map((f) => f.league.country)).size).toBeGreaterThanOrEqual(3);
    expect(bundle.fixtures.every((f) => typeof f.venue?.lat === "number")).toBe(true);
    expect(bundle.provider).toBe("statsbomb");
  });

  it("statuses NS→1H→HT→2H→FT and goals progress to the final score", () => {
    const [fx] = synthesize(bundle.fixtures.filter((f) => f.id === "3754316"), bundle.timeline);
    expect(stateAt(fx!, -1).fixture.status).toBe("NS");
    expect(stateAt(fx!, 600).fixture).toMatchObject({ status: "1H", elapsed: 11, homeGoals: 0 });
    expect(stateAt(fx!, fx!.h1End + 1).fixture.status).toBe("HT");
    expect(fx!.h2Start - fx!.h1End).toBe(HT_MATCH_SEC);
    expect(stateAt(fx!, fx!.h2Start + 60 * 20).fixture).toMatchObject({ status: "2H", elapsed: 66, homeGoals: 1 });
    expect(stateAt(fx!, fx!.ftAt).fixture).toMatchObject({ status: "FT", homeGoals: 2, awayGoals: 2 });
    const cps = fx!.checkpoints.map((c) => c.at);
    expect([...cps].sort((a, b) => a - b)).toEqual(cps);
  });
});

describe("historical replay through the live pipeline (zero provider calls)", () => {
  let t: TestDb;
  let redis: Redis;
  let now = new Date("2026-11-28T12:00:00Z");
  let worker: IngestWorker;
  const script = scriptedFetch([]);

  beforeAll(async () => {
    t = await createTestDb("pwreplay");
    redis = createRedis((process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, ""), { db: 17 });
    await redis.flushdb();
    // no key → any provider call would throw; the bundle path must not need one
    const providers = createProviders({ db: t.db, redis, fetchImpl: script.f, config: { primary: "apifootball", keys: {}, trackedLeagueIds: [39], featuredLeagueIds: [] } });
    worker = new IngestWorker({ db: t.db, redis, providers, log: silentLog, now: () => now });
  });
  afterAll(async () => {
    redis.disconnect();
    await t.drop();
  });

  it("emits all goals in match-time order at 6× and finishes", async () => {
    const start = now;
    const runId = await startReplayRun(t.db, redis, { kind: "historical", date: DATE, speed: 6, fixtureIds: SUBSET, now: start });
    const emitted: { realSec: number; env: EventEnvelope<unknown> }[] = [];
    // step the engine every 10 real seconds (= 1 match minute at 6×) until the run finishes
    for (let i = 0; i <= 120; i++) {
      now = new Date(start.getTime() + i * 10_000);
      for (const env of await worker.replay.step()) emitted.push({ realSec: i * 10, env });
      const [run] = await t.db.select().from(replayRuns).where(orm.eq(replayRuns.id, runId));
      if (run!.status !== "running") break;
    }
    const [run] = await t.db.select().from(replayRuns).where(orm.eq(replayRuns.id, runId));
    expect(run!.status).toBe("finished");
    // ~ (45+ext + 3 HT + 45+ext) match minutes / 6 → ≈ 16–17 real minutes
    expect(run!.stoppedAt!.getTime() - start.getTime()).toBeLessThan(18 * 60_000);

    const goals = emitted.filter((e) => e.env.type === "goal.scored");
    expect(goals).toHaveLength(20);
    expect(goals.every((g) => g.env.source === "replay")).toBe(true);
    expect(goals.every((g) => (g.env.payload as GoalPayload).scorer)).toBe(true);
    // time order: real emission time and match minute are both non-decreasing (all fixtures share T0)
    const key = (g: (typeof goals)[number]) => {
      const p = g.env.payload as GoalPayload;
      return (p.minute ?? 0) > 45 ? (p.minute ?? 0) + 3 : (p.minute ?? 0);
    };
    for (let i = 1; i < goals.length; i++) {
      expect(goals[i]!.realSec).toBeGreaterThanOrEqual(goals[i - 1]!.realSec);
      expect(key(goals[i]!)).toBeGreaterThanOrEqual(key(goals[i - 1]!) - 1);
    }
    // 6× speed: a 59' goal (Firmino, LIV) fires after ≈ (45+ext1+3+13.5) match min / 6 real min
    const firmino = goals.find((g) => (g.env.payload as GoalPayload).scorer === "Roberto Firmino")!;
    expect(firmino.realSec).toBeGreaterThan(((45 + 2 + 3 + 13) * 60) / 6 - 20);
    expect(firmino.realSec).toBeLessThan(((45 + 5 + 3 + 14) * 60) / 6 + 20);

    // replay rows only; no live rows touched; zero provider calls
    const rows = await t.db.select().from(fixtures);
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.source === "replay" && r.replayRunId === runId && r.status === "FT")).toBe(true);
    expect(rows.every((r) => r.geoPrecision === "venue")).toBe(true);
    expect(script.urls).toHaveLength(0);
    expect(await t.db.select().from(apiCallsLog)).toHaveLength(0);
    // stat samples → Pulse works
    const liv = rows.find((r) => r.afFixtureId === 3754316)!;
    const samples = await t.db.select().from(fixtureStatSamples).where(orm.eq(fixtureStatSamples.fixtureId, liv.id));
    expect(samples.length).toBeGreaterThanOrEqual(18);
    const pulse = await fixturePulse(t.db, liv.id);
    expect(pulse.possession?.home).toBeGreaterThan(50);
    expect(pulse.momentum.some((m) => m.value !== 0)).toBe(true);
    expect((await t.db.select().from(fixtureEvents).where(orm.eq(fixtureEvents.fixtureId, liv.id))).length).toBeGreaterThan(4);
  }, 240_000);

  it("finished replay fixtures stay on the live surface for the grace period", async () => {
    const live = await liveSummaries(t.db, {}, now);
    expect(live).toHaveLength(6);
    expect(live.every((f) => f.source === "replay" && f.geo?.precision === "venue")).toBe(true);
  });

  it("speed 60 replays the whole day in under 2 minutes of real time", async () => {
    const start = new Date(now.getTime() + 3600e3);
    now = start;
    const runId = await startReplayRun(t.db, redis, { kind: "historical", date: DATE, speed: 60, fixtureIds: SUBSET.slice(0, 2), now: start });
    let goals = 0;
    for (let i = 0; i <= 120; i++) {
      now = new Date(start.getTime() + i * 1000);
      goals += (await worker.replay.step()).filter((e) => e.type === "goal.scored").length;
      const [run] = await t.db.select().from(replayRuns).where(orm.eq(replayRuns.id, runId));
      if (run!.status !== "running") break;
    }
    expect(goals).toBe(8);
    const [run] = await t.db.select().from(replayRuns).where(orm.eq(replayRuns.id, runId));
    expect(run!.status).toBe("finished");
    expect(run!.stoppedAt!.getTime() - start.getTime()).toBeLessThan(120_000);
  }, 120_000);
});
