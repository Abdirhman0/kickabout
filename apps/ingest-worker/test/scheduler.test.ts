import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import { createRedis } from "@pw/runtime";
import { decideSchedule, liveWindows, msInside, prioritySet } from "../src/scheduler.ts";
import { LeaderLock } from "../src/leader.ts";

const at = (iso: string) => new Date(iso);

describe("auto scheduler (§6.4)", () => {
  const kickoffs = [at("2026-11-28T15:00:00Z"), at("2026-11-28T17:30:00Z"), at("2026-11-28T20:00:00Z")];
  const autoLive = { limit: 70, used: 0, reserved: 0, exhausted: false };

  it("merges live windows", () => {
    const w = liveWindows(kickoffs);
    expect(w).toHaveLength(3); // 14:55–17:10, 17:25–19:40, 19:55–22:10
    expect(new Date(w[0]![0]).toISOString()).toBe("2026-11-28T14:55:00.000Z");
    expect(new Date(w[2]![1]).toISOString()).toBe("2026-11-28T22:10:00.000Z");
    expect(liveWindows([at("2026-11-28T15:00:00Z"), at("2026-11-28T16:00:00Z")])).toHaveLength(1);
    expect(msInside(w, Date.parse("2026-11-28T22:00:00Z"), Date.parse("2026-11-29T00:00:00Z"))).toBe(10 * 60_000);
  });

  it("no tick outside windows", () => {
    expect(decideSchedule({ now: at("2026-11-28T10:00:00Z"), kickoffs, autoLive, showcases: [] }).mode).toBe("none");
  });

  it("spreads remaining calls over remaining window minutes, never below 300 s", () => {
    const d = decideSchedule({ now: at("2026-11-28T15:00:00Z"), kickoffs, autoLive, showcases: [] });
    // (130 + 135 + 135) window minutes left / 35 ticks ≈ 686 s
    expect(d).toMatchObject({ mode: "auto" });
    if (d.mode === "auto") expect(Math.round(d.intervalMs / 1000)).toBe(Math.round((400 * 60) / 35));
    const rich = decideSchedule({ now: at("2026-11-28T22:00:00Z"), kickoffs, autoLive, showcases: [] });
    if (rich.mode === "auto") expect(rich.intervalMs).toBe(300_000);
    expect(decideSchedule({ now: at("2026-11-28T15:00:00Z"), kickoffs, autoLive: { ...autoLive, used: 69 }, showcases: [] }).mode).toBe("none");
  });

  it("showcase window: 15 min, 40 calls → 45 s interval", () => {
    const d = decideSchedule({
      now: at("2026-11-28T09:05:00Z"),
      kickoffs,
      autoLive: { ...autoLive, reserved: 40 },
      showcases: [{ id: "s", startUtc: at("2026-11-28T09:00:00Z"), durationMin: 15, reserveCalls: 40, usedCalls: 4, status: "active" }],
    });
    expect(d).toEqual({ mode: "showcase", intervalMs: 45_000, showcaseId: "s", remainingReserve: 36 });
  });

  it("priority set: followed → featured → tier → kickoff, max 20", () => {
    const list = [
      { id: "a", followers: 0, leagueAfId: 253, kickoffUtc: "2026-11-28T15:00:00Z" },
      { id: "b", followers: 0, leagueAfId: 140, kickoffUtc: "2026-11-28T16:00:00Z" },
      { id: "c", followers: 2, leagueAfId: 330, kickoffUtc: "2026-11-28T17:00:00Z" },
      { id: "d", followers: 0, leagueAfId: 39, kickoffUtc: "2026-11-28T18:00:00Z" },
      { id: "e", followers: 0, leagueAfId: 140, kickoffUtc: "2026-11-28T14:00:00Z" },
    ];
    expect(prioritySet(list, [39], { 39: 1, 140: 1, 253: 3 })).toEqual(["c", "d", "e", "b", "a"]);
    expect(prioritySet(Array.from({ length: 30 }, (_, i) => ({ ...list[0]!, id: String(i) })), [], {})).toHaveLength(20);
  });
});

describe("leader lock", () => {
  let redis: Redis;
  beforeAll(async () => {
    redis = createRedis((process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, ""), { db: 17 });
    await redis.flushdb();
  });
  afterAll(() => redis.disconnect());

  it("only one instance holds lock:ingest; failover after release", async () => {
    const events: string[] = [];
    const opts = { key: "lock:ingest", ttlMs: 1000, renewMs: 100 };
    const a = new LeaderLock(redis, "a", { onAcquire: () => void events.push("a+"), onLose: () => void events.push("a-") }, opts);
    const b = new LeaderLock(redis, "b", { onAcquire: () => void events.push("b+"), onLose: () => void events.push("b-") }, opts);
    a.start();
    await new Promise((r) => setTimeout(r, 50));
    b.start();
    await new Promise((r) => setTimeout(r, 400));
    expect(a.leader).toBe(true);
    expect(b.leader).toBe(false);
    expect(await redis.pttl("lock:ingest")).toBeGreaterThan(500);
    await a.stop();
    await new Promise((r) => setTimeout(r, 300));
    expect(b.leader).toBe(true);
    await b.stop();
    expect(events).toEqual(["a+", "a-", "b+", "b-"]);
  });
});
