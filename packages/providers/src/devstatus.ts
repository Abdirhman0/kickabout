import { desc, eq, inArray } from "drizzle-orm";
import type { Redis } from "ioredis";
import type { BudgetStatus } from "@pw/contracts";
import { replayRuns, showcaseWindows, type DbOrTx } from "@pw/db";
import { nextUtcMidnight, utcDay, type Ledger } from "./budget/ledger.ts";

export const INGEST_KEYS = { lastTickAt: "ingest:lastTickAt", nextTickAt: "ingest:nextTickAt" } as const;

/** Dev Panel budget snapshot (contracts/dev.ts BudgetStatus) — shared by api `/dev/budget`, realtime `dev` snapshots and ingest. */
export async function buildBudgetStatus(db: DbOrTx, redis: Redis, ledger: Ledger, providerConfigured: boolean, now = new Date()): Promise<BudgetStatus> {
  const pools = await ledger.status(utcDay(now));
  const [sc] = await db
    .select()
    .from(showcaseWindows)
    .where(inArray(showcaseWindows.status, ["scheduled", "active"]))
    .orderBy(showcaseWindows.startUtc)
    .limit(1);
  const [rp] = await db.select().from(replayRuns).where(eq(replayRuns.status, "running")).orderBy(desc(replayRuns.startedAt)).limit(1);
  const [last, next] = await redis.mget(INGEST_KEYS.lastTickAt, INGEST_KEYS.nextTickAt);
  return {
    day: utcDay(now),
    resetsAt: nextUtcMidnight(now).toISOString(),
    totalLimit: ledger.cfg.dailyLimit,
    totalUsed: pools.reduce((s, p) => s + p.used, 0),
    providerConfigured,
    pools: pools.map((p) => ({ ...p, exhausted: p.exhausted || p.used + p.reserved >= p.limit })),
    showcase: sc
      ? { id: sc.id, startUtc: sc.startUtc.toISOString(), durationMin: sc.durationMin, reserveCalls: sc.reserveCalls, usedCalls: sc.usedCalls, status: sc.status }
      : null,
    replay: rp ? { id: rp.id, kind: rp.kind, sourceDate: rp.sourceDate, speed: rp.speed, status: rp.status, startedAt: rp.startedAt.toISOString() } : null,
    lastTickAt: last ?? null,
    nextTickAt: next ?? null,
  };
}
