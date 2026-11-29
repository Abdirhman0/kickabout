import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { fixtureEvents, fixtureLineups, fixtures, fixtureStatSamples, ingestSnapshots, orm, publishOutboxBatch } from "@pw/db";
import { createProviders, type Providers } from "@pw/providers";
import { fixtureDetail, fixturePulse } from "@pw/providers/readmodel";
import { createRedis } from "@pw/runtime";
import type { EventEnvelope, GoalPayload } from "@pw/contracts";
import { IngestWorker } from "../src/worker.ts";
import { fixtureBody, scriptedFetch, silentLog } from "./helpers.ts";

let t: TestDb;
let redis: Redis;
let sub: Redis;
let providers: Providers;
let worker: IngestWorker;
const script = scriptedFetch([], { "x-ratelimit-requests-remaining": "99" });
const received: { channel: string; env: EventEnvelope<unknown> }[] = [];

beforeAll(async () => {
  t = await createTestDb("pwingest");
  const url = (process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, "");
  redis = createRedis(url, { db: 17 });
  sub = createRedis(url, { db: 17 });
  await redis.flushdb();
  await sub.psubscribe("rt:*");
  sub.on("pmessage", (_p, channel, msg) => received.push({ channel, env: JSON.parse(msg) as EventEnvelope<unknown> }));
  providers = createProviders({
    db: t.db,
    redis,
    fetchImpl: script.f,
    config: { primary: "apifootball", keys: { apifootball: "test-key" }, trackedLeagueIds: [39], featuredLeagueIds: [39] },
  });
  worker = new IngestWorker({ db: t.db, redis, providers, log: silentLog });
});
afterAll(async () => {
  sub.disconnect();
  redis.disconnect();
  await t.drop();
});

const brief = (es: EventEnvelope<unknown>[]) => es.map((e) => [e.type, e.seq]);

describe("ingest pipeline with recorded provider JSON (no network)", () => {
  let fixtureId = "";
  const all: EventEnvelope<unknown>[] = [];

  it("tick 1 — first sighting creates the fixture (untracked league filtered out)", async () => {
    script.queue.push(fixtureBody("tick1-live.json"));
    const out = await worker.tick({ pool: "auto_live" }, false);
    all.push(...out);
    expect(brief(out)).toEqual([
      ["fixture.updated", 1],
      ["fixture.summary", 1],
    ]);
    const rows = await t.db.select().from(fixtures);
    expect(rows).toHaveLength(1);
    fixtureId = rows[0]!.id;
    expect(rows[0]).toMatchObject({ afFixtureId: 1035001, source: "live", status: "1H", elapsed: 23, homeGoals: 0, seq: 1 });
    expect(rows[0]!.geoPrecision).toBe("country"); // no venue coords, no team city → England centroid + jitter
    expect(out[0]!.source).toBe("live");
  });

  it("tick 2 — score change without details → goal.scored with scorer null", async () => {
    script.queue.push(fixtureBody("tick2-live.json"));
    const out = await worker.tick({ pool: "auto_live" }, false);
    all.push(...out);
    expect(brief(out)).toEqual([
      ["fixture.updated", 2],
      ["fixture.summary", 2],
      ["goal.scored", 3],
    ]);
    expect(out[2]!.payload).toMatchObject({ homeGoals: 1, awayGoals: 0, scorer: null, minute: 28, homeShort: "LIV" });
  });

  it("tick 3 — details arrive → events/stats/lineups + goal.enriched", async () => {
    script.queue.push(fixtureBody("tick3-ids.json"));
    const r = await worker.handleManual({ kind: "details", params: { ids: ["1035001"] }, requestedBy: null });
    expect(r).toEqual({ envelopes: 3 });
    const out = (await t.db.select().from(fixtures))[0]!;
    expect(out.seq).toBe(5);
    expect(await t.db.select().from(fixtureEvents).where(orm.eq(fixtureEvents.fixtureId, fixtureId))).toHaveLength(2);
    expect(await t.db.select().from(fixtureLineups)).toHaveLength(2);
    expect(await t.db.select().from(fixtureStatSamples)).toHaveLength(1);
    expect(script.urls.at(-1)).toContain("ids=1035001");
  });

  it("tick 4 — identical details → nothing emitted (dedupe), but a stat sample is recorded", async () => {
    script.queue.push(fixtureBody("tick3-ids.json"));
    expect(await worker.handleManual({ kind: "details", params: { ids: ["1035001"] }, requestedBy: null })).toEqual({ envelopes: 0 });
    expect(await t.db.select().from(fixtureStatSamples)).toHaveLength(2);
  });

  it("tick 5 — away goal, 2H", async () => {
    script.queue.push(fixtureBody("tick5-live.json"));
    const out = await worker.tick({ pool: "auto_live" }, false);
    expect(brief(out)).toEqual([
      ["fixture.updated", 6],
      ["fixture.summary", 6],
      ["goal.scored", 7],
    ]);
    expect(out[2]!.payload).toMatchObject({ homeGoals: 1, awayGoals: 1, scorer: null });
  });

  it("outbox publishes exactly the expected events, contiguous seq per room", async () => {
    while ((await publishOutboxBatch(t.db, redis)) > 0);
    await new Promise((r) => setTimeout(r, 200));
    const room = received.filter((m) => m.channel === `rt:fixture:${fixtureId}`);
    expect(room.map((m) => [m.env.type, m.env.seq])).toEqual([
      ["fixture.updated", 1],
      ["fixture.updated", 2],
      ["goal.scored", 3],
      ["fixture.updated", 4],
      ["goal.enriched", 5],
      ["fixture.updated", 6],
      ["goal.scored", 7],
    ]);
    const live = received.filter((m) => m.channel === "rt:live" && m.env.entityId === fixtureId);
    expect(live.map((m) => m.env.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const enriched = room[4]!.env.payload as GoalPayload;
    expect(enriched).toMatchObject({ scorer: "M. Salah", assist: "A. Robertson", homeGoals: 1, awayGoals: 0, minute: 27 });
    const goals = await redis.xrange("ev:goal", "-", "+");
    expect(goals.map(([, f]) => (JSON.parse(f[1]!) as EventEnvelope<unknown>).type)).toEqual(["goal.scored", "goal.enriched", "goal.scored"]);
    expect((await redis.xrange("ev:fixture", "-", "+")).length).toBe(4);
  });

  it("every provider response was stored; budget ledger counted 5 calls", async () => {
    expect(await t.db.select().from(ingestSnapshots)).toHaveLength(5);
    const pools = await providers.ledger.status();
    // header says 99 remaining → provider authoritative: at least 1 used; ledger counted its own calls
    expect(pools.find((p) => p.pool === "auto_live")!.used).toBe(3);
    expect(pools.find((p) => p.pool === "manual")!.used).toBe(2);
  });

  it("read models: detail + pulse", async () => {
    const d = await fixtureDetail(t.db, fixtureId);
    expect(d).toMatchObject({ homeGoals: 1, awayGoals: 1, status: "2H", seq: 7 });
    expect(d!.events.map((e) => e.type)).toEqual(["card", "goal"]);
    expect(d!.lineups[0]!.formation).toBe("4-3-3");
    expect(d!.lastEvent).toBe("27' GOAL M. Salah");
    const p = await fixturePulse(t.db, fixtureId);
    expect(p.possession).toEqual({ home: 48, away: 52 });
    expect(p.momentum[0]!.value).toBe(3 * 3 + 2 + 0.5 * 4 - (3 * 1 + 0.5 * 1));
  });
});
