import { and, eq, sql } from "drizzle-orm";
import type { BudgetPool } from "@pw/contracts";
import { apiBudgetLedger, apiCallsLog, showcaseWindows, type Db, type DbOrTx } from "@pw/db";

export const POOLS: BudgetPool[] = ["auto_reference", "auto_live", "manual"];

export type BudgetConfig = {
  /** Hard daily cap across all pools (API-Football free plan: 100). */
  dailyLimit: number;
  poolLimits: Record<BudgetPool, number>;
  perMinute: number;
  showcaseReserve: number;
  showcaseDefaultMinutes: number;
};

export function budgetConfigFromEnv(e: NodeJS.ProcessEnv = process.env): BudgetConfig {
  const int = (k: string, d: number) => (e[k] ? Number.parseInt(e[k]!, 10) : d);
  const auto = int("BUDGET_AUTO", 75);
  const reference = int("BUDGET_AUTO_REFERENCE", 5);
  return {
    dailyLimit: int("APIFOOTBALL_DAILY_LIMIT", 100),
    poolLimits: { auto_reference: reference, auto_live: auto - reference, manual: int("BUDGET_MANUAL", 25) },
    perMinute: int("APIFOOTBALL_PER_MINUTE", 10),
    showcaseReserve: int("SHOWCASE_RESERVE_CALLS", 40),
    showcaseDefaultMinutes: int("SHOWCASE_DEFAULT_MINUTES", 15),
  };
}

/** UTC day key (pools reset at 00:00 UTC). */
export const utcDay = (d: Date = new Date()): string => d.toISOString().slice(0, 10);
export const nextUtcMidnight = (d: Date = new Date()): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));

export type LedgerRow = { pool: BudgetPool; used: number; reserved: number; limit: number; exhausted: boolean };
export type ReserveMeta = { provider: string; endpoint: string; params: Record<string, unknown>; showcaseWindowId?: string | null };
export type ReserveResult =
  | { ok: true; callId: string; day: string }
  | { ok: false; reason: "pool_exhausted" | "pool_limit" | "daily_cap" | "showcase_reserve" };

/**
 * Postgres budget ledger (§6.2). Every mutation locks the day's rows with SELECT … FOR UPDATE inside one transaction,
 * so N concurrent reservers (even across processes) can never exceed a pool limit or the hard daily cap.
 */
export class Ledger {
  constructor(
    private readonly db: Db,
    readonly cfg: BudgetConfig,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async lockDay(tx: DbOrTx, day: string): Promise<Map<BudgetPool, LedgerRow>> {
    await tx
      .insert(apiBudgetLedger)
      .values(POOLS.map((pool) => ({ day, pool, used: 0, reserved: 0, limit: this.cfg.poolLimits[pool] })))
      .onConflictDoNothing();
    const rows = await tx.select().from(apiBudgetLedger).where(eq(apiBudgetLedger.day, day)).orderBy(apiBudgetLedger.pool).for("update");
    return new Map(rows.map((r) => [r.pool, { pool: r.pool, used: r.used, reserved: r.reserved, limit: r.limit, exhausted: r.exhausted }]));
  }

  /** Reserve one call from `pool` and write its api_calls_log row in the same transaction. */
  async reserve(pool: BudgetPool, meta: ReserveMeta): Promise<ReserveResult> {
    const day = utcDay(this.now());
    return this.db.transaction(async (tx) => {
      const rows = await this.lockDay(tx, day);
      const row = rows.get(pool)!;
      if (row.exhausted) return { ok: false, reason: "pool_exhausted" } as const;
      const totalUsed = [...rows.values()].reduce((s, r) => s + r.used, 0);
      const totalReserved = [...rows.values()].reduce((s, r) => s + r.reserved, 0);
      let reserved = row.reserved;
      if (meta.showcaseWindowId) {
        if (pool !== "auto_live" || row.reserved < 1) return { ok: false, reason: "showcase_reserve" } as const;
        if (totalUsed + 1 > this.cfg.dailyLimit) return { ok: false, reason: "daily_cap" } as const;
        reserved -= 1;
        await tx
          .update(showcaseWindows)
          .set({ usedCalls: sql`${showcaseWindows.usedCalls} + 1` })
          .where(eq(showcaseWindows.id, meta.showcaseWindowId));
      } else {
        if (row.used + row.reserved + 1 > row.limit) return { ok: false, reason: "pool_limit" } as const;
        if (totalUsed + totalReserved + 1 > this.cfg.dailyLimit) return { ok: false, reason: "daily_cap" } as const;
      }
      await tx
        .update(apiBudgetLedger)
        .set({ used: row.used + 1, reserved })
        .where(and(eq(apiBudgetLedger.day, day), eq(apiBudgetLedger.pool, pool)));
      const [log] = await tx
        .insert(apiCallsLog)
        .values({ day, pool, provider: meta.provider, endpoint: meta.endpoint, params: meta.params })
        .returning({ id: apiCallsLog.id });
      return { ok: true, callId: log!.id, day } as const;
    });
  }

  /**
   * Records the response and syncs with the provider's daily-remaining header (provider is authoritative):
   * if `remaining < dailyLimit − totalUsed`, the call's pool absorbs the difference. Returns the adjustment applied.
   */
  async complete(callId: string, day: string, pool: BudgetPool, res: { status: number; remaining: number | null }): Promise<number> {
    return this.db.transaction(async (tx) => {
      await tx.update(apiCallsLog).set({ status: res.status, remainingHeader: res.remaining }).where(eq(apiCallsLog.id, callId));
      if (res.remaining === null || !Number.isFinite(res.remaining)) return 0;
      const rows = await this.lockDay(tx, day);
      const totalUsed = [...rows.values()].reduce((s, r) => s + r.used, 0);
      const diff = this.cfg.dailyLimit - res.remaining - totalUsed;
      if (diff <= 0) return 0;
      const row = rows.get(pool)!;
      await tx
        .update(apiBudgetLedger)
        .set({ used: row.used + diff })
        .where(and(eq(apiBudgetLedger.day, day), eq(apiBudgetLedger.pool, pool)));
      return diff;
    });
  }

  async markExhausted(pool: BudgetPool, day = utcDay(this.now())): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockDay(tx, day);
      await tx.update(apiBudgetLedger).set({ exhausted: true }).where(and(eq(apiBudgetLedger.day, day), eq(apiBudgetLedger.pool, pool)));
    });
  }

  /** Showcase window creation: set aside min(n, remaining auto_live) calls (ledger column `reserved`). */
  async reserveShowcase(n: number, day = utcDay(this.now())): Promise<number> {
    return this.db.transaction(async (tx) => {
      const rows = await this.lockDay(tx, day);
      const row = rows.get("auto_live")!;
      const totalUsed = [...rows.values()].reduce((s, r) => s + r.used + r.reserved, 0);
      const available = Math.max(0, Math.min(row.limit - row.used - row.reserved, this.cfg.dailyLimit - totalUsed));
      const take = row.exhausted ? 0 : Math.min(n, available);
      if (take > 0)
        await tx
          .update(apiBudgetLedger)
          .set({ reserved: row.reserved + take })
          .where(and(eq(apiBudgetLedger.day, day), eq(apiBudgetLedger.pool, "auto_live")));
      return take;
    });
  }

  /** Releases unused showcase reserve back to the auto_live pool. */
  async releaseShowcase(n: number, day = utcDay(this.now())): Promise<number> {
    if (n <= 0) return 0;
    return this.db.transaction(async (tx) => {
      const rows = await this.lockDay(tx, day);
      const row = rows.get("auto_live")!;
      const give = Math.min(n, row.reserved);
      await tx
        .update(apiBudgetLedger)
        .set({ reserved: row.reserved - give })
        .where(and(eq(apiBudgetLedger.day, day), eq(apiBudgetLedger.pool, "auto_live")));
      return give;
    });
  }

  async status(day = utcDay(this.now())): Promise<LedgerRow[]> {
    const rows = await this.db.select().from(apiBudgetLedger).where(eq(apiBudgetLedger.day, day));
    const by = new Map(rows.map((r) => [r.pool, r]));
    return POOLS.map((pool) => {
      const r = by.get(pool);
      return { pool, used: r?.used ?? 0, reserved: r?.reserved ?? 0, limit: r?.limit ?? this.cfg.poolLimits[pool], exhausted: r?.exhausted ?? false };
    });
  }

  /** Calls `pool` can still make right now (excluding showcase reserve). */
  async available(pool: BudgetPool, day = utcDay(this.now())): Promise<number> {
    const rows = await this.status(day);
    const row = rows.find((r) => r.pool === pool)!;
    if (row.exhausted) return 0;
    const total = rows.reduce((s, r) => s + r.used + r.reserved, 0);
    return Math.max(0, Math.min(row.limit - row.used - row.reserved, this.cfg.dailyLimit - total));
  }
}
