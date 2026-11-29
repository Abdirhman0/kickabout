import type { Redis } from "ioredis";
import { CHANNELS, EVENT_TYPES, type BudgetPool } from "@pw/contracts";
import { ingestSnapshots, makeEnvelope, type Db } from "@pw/db";
import { providerGet, type FetchLike, type ProviderName, type RawResponse } from "../http/hosts.ts";
import { Ledger, utcDay, type BudgetConfig } from "./ledger.ts";
import { TokenBucket } from "./token-bucket.ts";

export class ProviderError extends Error {
  constructor(
    readonly code: "NOT_CONFIGURED" | "BUDGET" | "RATE_LIMITED_LOCAL" | "EXHAUSTED" | "HTTP" | "NETWORK",
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export type CallResult = RawResponse & { snapshotId: string; remaining: number | null; adjusted: number };

export type BudgetedClientOptions = {
  db: Db;
  redis: Redis;
  cfg: BudgetConfig;
  keys: Partial<Record<ProviderName, string>>;
  fetchImpl?: FetchLike;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** Max time to wait for a per-minute token (default 70 s). */
  maxWaitMs?: number;
};

/** API-Football reports quota problems as HTTP 200 with `errors: {requests|rateLimit: "..."}`. */
export function quotaError(body: unknown): string | null {
  const errors = (body as { errors?: unknown } | null)?.errors;
  if (!errors || Array.isArray(errors)) return null;
  const e = errors as Record<string, unknown>;
  for (const k of ["requests", "rateLimit", "token"]) if (typeof e[k] === "string") return `${k}: ${e[k] as string}`;
  return null;
}

/**
 * The only HTTP path to providers (§8.1). Per call: per-minute token (Redis) → ledger reserve (Postgres, FOR UPDATE,
 * same tx as api_calls_log) → HTTP → ingest_snapshots row → header sync → exhaustion handling (+ rt:dev alert).
 */
export class BudgetedClient {
  readonly ledger: Ledger;
  private readonly fetchImpl: FetchLike;
  private readonly buckets = new Map<ProviderName, TokenBucket>();

  constructor(private readonly o: BudgetedClientOptions) {
    this.ledger = new Ledger(o.db, o.cfg, o.now);
    this.fetchImpl = o.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  isConfigured(provider: ProviderName): boolean {
    return Boolean(this.o.keys[provider]);
  }

  private bucket(provider: ProviderName): TokenBucket {
    let b = this.buckets.get(provider);
    if (!b) {
      b = new TokenBucket(this.o.redis, `tb:${provider}`, provider === "footballdata" ? 10 : this.o.cfg.perMinute, () => (this.o.now ?? (() => new Date()))().getTime());
      this.buckets.set(provider, b);
    }
    return b;
  }

  private async alert(kind: string, message: string, extra: Record<string, unknown> = {}): Promise<void> {
    const env = makeEnvelope({ type: EVENT_TYPES.devAlert, source: "manual", entityId: "budget", seq: 0, payload: { kind, message, ...extra } });
    await this.o.redis.publish(CHANNELS.dev, JSON.stringify(env)).catch(() => 0);
  }

  async call(
    provider: ProviderName,
    pool: BudgetPool,
    endpoint: string,
    params: Record<string, string | number | undefined>,
    opts: { showcaseWindowId?: string | null } = {},
  ): Promise<CallResult> {
    const key = this.o.keys[provider];
    if (!key) throw new ProviderError("NOT_CONFIGURED", `${provider}: no API key configured`);
    const okToken = await this.bucket(provider).acquire(this.o.maxWaitMs ?? 70_000, this.o.sleep);
    if (!okToken) throw new ProviderError("RATE_LIMITED_LOCAL", "per-minute token bucket empty");
    const cleanParams = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== "")) as Record<string, string | number>;
    const r = await this.ledger.reserve(pool, { provider, endpoint, params: cleanParams, showcaseWindowId: opts.showcaseWindowId ?? null });
    if (!r.ok) throw new ProviderError("BUDGET", `budget refused (${pool}: ${r.reason})`);

    let res: RawResponse;
    try {
      res = await providerGet(this.fetchImpl, provider, key, endpoint, cleanParams);
    } catch (e) {
      await this.ledger.complete(r.callId, r.day, pool, { status: 0, remaining: null });
      throw new ProviderError("NETWORK", e instanceof Error ? e.message : String(e));
    }
    const [snap] = await this.o.db
      .insert(ingestSnapshots)
      .values({ provider, endpoint, params: cleanParams, httpStatus: res.status, body: res.body as object, calls: 1, fetchedAt: (this.o.now ?? (() => new Date()))() })
      .returning({ id: ingestSnapshots.id });
    const remRaw = provider === "apifootball" ? res.headers["x-ratelimit-requests-remaining"] : undefined;
    const remaining = remRaw !== undefined && remRaw !== "" && Number.isFinite(Number(remRaw)) ? Number(remRaw) : null;
    const adjusted = await this.ledger.complete(r.callId, r.day, pool, { status: res.status, remaining });

    const qe = quotaError(res.body);
    if (res.status === 429 || qe) {
      await this.ledger.markExhausted(pool, r.day);
      await this.alert("pool_exhausted", `${provider} ${res.status === 429 ? "HTTP 429" : qe}`, { pool, day: r.day });
      throw new ProviderError("EXHAUSTED", `${provider}: quota exhausted (${pool})`, res.status);
    }
    if (adjusted > 0) await this.alert("header_sync", `provider reports ${adjusted} more calls used than the ledger`, { pool, adjusted, day: utcDay() });
    if (res.status >= 400) throw new ProviderError("HTTP", `${provider} ${endpoint}: HTTP ${res.status}`, res.status);
    return { ...res, snapshotId: snap!.id, remaining, adjusted };
  }
}
