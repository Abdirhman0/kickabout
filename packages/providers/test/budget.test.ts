import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { apiBudgetLedger, apiCallsLog, ingestSnapshots, showcaseWindows, orm } from "@pw/db";
import { createRedis } from "@pw/runtime";
import type { Redis } from "ioredis";
import { BudgetedClient, Ledger, ProviderError, TokenBucket, type BudgetConfig, type FetchLike } from "../src/index.ts";

const cfg: BudgetConfig = { dailyLimit: 100, poolLimits: { auto_reference: 5, auto_live: 70, manual: 25 }, perMinute: 1000, showcaseReserve: 40, showcaseDefaultMinutes: 15 };
const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
const meta = { provider: "apifootball", endpoint: "/fixtures", params: {} };

/** Mocked fetch: returns a recorded body + headers; records requested URLs. */
function mockFetch(handler: (url: string) => { status?: number; body: string; headers?: Record<string, string> }) {
  const urls: string[] = [];
  const f: FetchLike = async (url) => {
    urls.push(url);
    const r = handler(url);
    const headers = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      status: r.status ?? 200,
      headers: { get: (n: string) => headers.get(n.toLowerCase()) ?? null },
      json: async () => JSON.parse(r.body),
      text: async () => r.body,
      arrayBuffer: async () => new TextEncoder().encode(r.body).buffer as ArrayBuffer,
    };
  };
  return { f, urls };
}

let t: TestDb;
let redis: Redis;
beforeAll(async () => {
  t = await createTestDb("pwprov");
  redis = createRedis((process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, ""), { db: 16 });
});
afterAll(async () => {
  redis.disconnect();
  await t.drop();
});
beforeEach(async () => {
  await t.db.delete(apiBudgetLedger);
  await t.db.delete(apiCallsLog);
  await t.db.delete(ingestSnapshots);
  await redis.flushdb();
});

describe("Ledger", () => {
  it("50 parallel reserves never exceed the pool limit (25)", async () => {
    const ledger = new Ledger(t.db, cfg);
    const results = await Promise.all(Array.from({ length: 50 }, () => ledger.reserve("manual", meta)));
    expect(results.filter((r) => r.ok)).toHaveLength(25);
    const [row] = await t.db.select().from(apiBudgetLedger).where(orm.eq(apiBudgetLedger.pool, "manual"));
    expect(row!.used).toBe(25);
    const logs = await t.db.select().from(apiCallsLog);
    expect(logs).toHaveLength(25);
  });

  it("enforces the hard daily cap across pools (101st call refused)", async () => {
    const ledger = new Ledger(t.db, { ...cfg, poolLimits: { auto_reference: 50, auto_live: 50, manual: 50 } });
    const all = await Promise.all([
      ...Array.from({ length: 50 }, () => ledger.reserve("auto_live", meta)),
      ...Array.from({ length: 30 }, () => ledger.reserve("manual", meta)),
      ...Array.from({ length: 30 }, () => ledger.reserve("auto_reference", meta)),
    ]);
    expect(all.filter((r) => r.ok)).toHaveLength(100);
    expect(all.filter((r) => !r.ok && r.reason === "daily_cap").length).toBeGreaterThan(0);
  });

  it("header sync: provider is authoritative", async () => {
    const ledger = new Ledger(t.db, cfg);
    const r = await ledger.reserve("auto_live", meta);
    if (!r.ok) throw new Error("reserve failed");
    // provider says 90 remaining → 10 used, ledger knows 1 → pool absorbs 9
    expect(await ledger.complete(r.callId, r.day, "auto_live", { status: 200, remaining: 90 })).toBe(9);
    const rows = await ledger.status();
    expect(rows.find((x) => x.pool === "auto_live")!.used).toBe(10);
    // provider reporting MORE remaining never lowers our count
    expect(await ledger.complete(r.callId, r.day, "auto_live", { status: 200, remaining: 99 })).toBe(0);
    expect((await ledger.status()).find((x) => x.pool === "auto_live")!.used).toBe(10);
  });

  it("showcase reserve: set aside, draw, release", async () => {
    const ledger = new Ledger(t.db, cfg);
    const [w] = await t.db.insert(showcaseWindows).values({ startUtc: new Date(), durationMin: 15, reserveCalls: 40 }).returning();
    expect(await ledger.reserveShowcase(40)).toBe(40);
    // normal auto_live can only use 70 − 40 = 30
    const normal = await Promise.all(Array.from({ length: 35 }, () => ledger.reserve("auto_live", meta)));
    expect(normal.filter((r) => r.ok)).toHaveLength(30);
    // showcase draws from the reserve even though the normal share is gone
    const sc = await Promise.all(Array.from({ length: 5 }, () => ledger.reserve("auto_live", { ...meta, showcaseWindowId: w!.id })));
    expect(sc.every((r) => r.ok)).toBe(true);
    let row = (await ledger.status()).find((x) => x.pool === "auto_live")!;
    expect(row).toMatchObject({ used: 35, reserved: 35 });
    const [win] = await t.db.select().from(showcaseWindows).where(orm.eq(showcaseWindows.id, w!.id));
    expect(win!.usedCalls).toBe(5);
    expect(await ledger.releaseShowcase(35)).toBe(35);
    row = (await ledger.status()).find((x) => x.pool === "auto_live")!;
    expect(row).toMatchObject({ used: 35, reserved: 0 });
    // released calls are available to normal polling again
    expect(await ledger.available("auto_live")).toBe(35);
  });

  it("showcase reserve is capped by what remains", async () => {
    const ledger = new Ledger(t.db, cfg);
    await Promise.all(Array.from({ length: 50 }, () => ledger.reserve("auto_live", meta)));
    expect(await ledger.reserveShowcase(40)).toBe(20);
  });
});

describe("TokenBucket", () => {
  it("allows `perMinute` tokens then asks to wait; refills over time", async () => {
    let now = 1_000_000;
    const b = new TokenBucket(redis, "tb:test", 10, () => now);
    for (let i = 0; i < 10; i++) expect(await b.take()).toBe(0);
    const wait = await b.take();
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(6000);
    now += 6000; // one token per 6 s
    expect(await b.take()).toBe(0);
    expect(await b.take()).toBeGreaterThan(0);
  });

  it("acquire() sleeps up to maxWait, else refuses", async () => {
    let now = 0;
    const b = new TokenBucket(redis, "tb:test2", 1, () => now);
    expect(await b.acquire(0)).toBe(true);
    expect(await b.acquire(1000)).toBe(false);
    const ok = await b.acquire(70_000, async (ms) => {
      now += ms;
    });
    expect(ok).toBe(true);
    expect(now).toBeGreaterThanOrEqual(59_000);
  });
});

describe("BudgetedClient", () => {
  it("stores every response in ingest_snapshots and syncs the header", async () => {
    const { f, urls } = mockFetch(() => ({ body: fixture("af-live.json"), headers: { "x-ratelimit-requests-remaining": "97", "x-ratelimit-requests-limit": "100" } }));
    const c = new BudgetedClient({ db: t.db, redis, cfg, keys: { apifootball: "test-key" }, fetchImpl: f });
    const res = await c.call("apifootball", "auto_live", "/fixtures", { live: "all" });
    expect(res.status).toBe(200);
    expect(res.remaining).toBe(97);
    expect(res.adjusted).toBe(2);
    expect(urls[0]).toContain("/fixtures?live=all");
    const snaps = await t.db.select().from(ingestSnapshots);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]!.endpoint).toBe("/fixtures");
    const [log] = await t.db.select().from(apiCallsLog);
    expect(log).toMatchObject({ status: 200, remainingHeader: 97, pool: "auto_live" });
  });

  it("refuses without a key and makes zero calls", async () => {
    const { f, urls } = mockFetch(() => ({ body: "{}" }));
    const c = new BudgetedClient({ db: t.db, redis, cfg, keys: {}, fetchImpl: f });
    await expect(c.call("apifootball", "manual", "/status", {})).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    expect(urls).toHaveLength(0);
    expect(await t.db.select().from(apiCallsLog)).toHaveLength(0);
  });

  it("429 / quota error → pool exhausted + rt:dev alert; next call refused without HTTP", async () => {
    const sub = createRedis((process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, ""), { db: 16 });
    const alerts: string[] = [];
    await sub.subscribe("rt:dev");
    sub.on("message", (_ch, m) => alerts.push(m));
    let n = 0;
    const { f, urls } = mockFetch(() =>
      n++ === 0
        ? { status: 200, body: JSON.stringify({ errors: { requests: "You have reached the request limit for the day" }, response: [] }) }
        : { status: 429, body: "{}" },
    );
    const c = new BudgetedClient({ db: t.db, redis, cfg, keys: { apifootball: "k" }, fetchImpl: f });
    await expect(c.call("apifootball", "manual", "/fixtures", { live: "all" })).rejects.toBeInstanceOf(ProviderError);
    const row = (await c.ledger.status()).find((r) => r.pool === "manual")!;
    expect(row.exhausted).toBe(true);
    await expect(c.call("apifootball", "manual", "/fixtures", { live: "all" })).rejects.toMatchObject({ code: "BUDGET" });
    expect(urls).toHaveLength(1);
    // HTTP 429 on another pool also exhausts it
    await expect(c.call("apifootball", "auto_live", "/fixtures", { live: "all" })).rejects.toMatchObject({ code: "EXHAUSTED" });
    expect((await c.ledger.status()).find((r) => r.pool === "auto_live")!.exhausted).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(alerts.length).toBe(2);
    expect(JSON.parse(alerts[0]!)).toMatchObject({ type: "dev.alert", payload: { kind: "pool_exhausted", pool: "manual" } });
    sub.disconnect();
  });
});
