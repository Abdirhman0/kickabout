import { createHash } from "node:crypto";
import { ingestSnapshots, type Db } from "@pw/db";
import { openGet, type FetchLike, type OpenSourceName } from "../http/hosts.ts";

export class OpenSourceError extends Error {
  constructor(
    readonly code: "COOLDOWN" | "HTTP" | "NETWORK",
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export type OpenClientOptions = {
  /** When set, raw 200 responses are cached in ingest_snapshots (only when the body changed since the last identical request). */
  db?: Db | null;
  fetchImpl?: FetchLike;
  userAgent?: string;
  /** Global concurrency across all open sources (default 4). */
  maxConcurrency?: number;
  /** Minimum gap between two request starts per source (TheSportsDB's free key is strict: default 10 s). */
  minGapMs?: Partial<Record<OpenSourceName, number>>;
  /** Retries on 429 / 5xx / network errors (exponential backoff, default 2). */
  retries?: number;
  backoffMs?: number;
  /** Cooldown per source after a 429 that survived the retries (default 120 s). */
  cooldownMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type OpenStats = {
  calls: number;
  ok: number;
  errors: number;
  retries: number;
  rateLimited: number;
  snapshots: number;
  inFlight: number;
  maxInFlight: number;
  cooldownUntil: Partial<Record<OpenSourceName, string>>;
  lastError: string | null;
};

export type OpenResult = { status: number; body: unknown; url: string; snapshotId: string | null };

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Polite HTTP client for the key-less sources (ESPN, TheSportsDB). They are not quota-limited, so no budget ledger:
 * a global semaphore (≤ 4 in flight), a per-source minimum gap, exponential backoff on 429/5xx, a cooldown after
 * persistent 429s, a configurable User-Agent (PROVIDER_USER_AGENT) and change-only raw-response caching in ingest_snapshots.
 */
export class OpenClient {
  readonly stats: OpenStats = {
    calls: 0, ok: 0, errors: 0, retries: 0, rateLimited: 0, snapshots: 0, inFlight: 0, maxInFlight: 0, cooldownUntil: {}, lastError: null,
  };
  private readonly fetchImpl: FetchLike;
  private readonly max: number;
  private readonly waiters: (() => void)[] = [];
  private readonly nextStart = new Map<OpenSourceName, number>();
  private readonly cooldown = new Map<OpenSourceName, number>();
  private readonly lastHash = new Map<string, string>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  readonly userAgent: string;

  constructor(private readonly o: OpenClientOptions = {}) {
    this.fetchImpl = o.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.max = Math.max(1, Math.min(4, o.maxConcurrency ?? 4));
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? realSleep;
    this.userAgent = o.userAgent || process.env.PROVIDER_USER_AGENT || "KickaboutShowcase/0.1 (private showcase)";
  }

  private gap(source: OpenSourceName): number {
    return this.o.minGapMs?.[source] ?? (source === "thesportsdb" ? 10_000 : 0);
  }

  private async acquire(): Promise<void> {
    if (this.stats.inFlight < this.max) {
      this.stats.inFlight++;
    } else {
      await new Promise<void>((r) => this.waiters.push(r));
    }
    this.stats.maxInFlight = Math.max(this.stats.maxInFlight, this.stats.inFlight);
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) next(); // slot handed over, inFlight unchanged
    else this.stats.inFlight--;
  }

  /** Reserves the next start slot of a source (per-source pacing, independent of the global semaphore). */
  private async pace(source: OpenSourceName): Promise<void> {
    const g = this.gap(source);
    if (g <= 0) return;
    const now = this.now();
    const at = Math.max(now, this.nextStart.get(source) ?? 0);
    this.nextStart.set(source, at + g);
    if (at > now) await this.sleep(at - now);
  }

  inCooldown(source: OpenSourceName): boolean {
    return (this.cooldown.get(source) ?? 0) > this.now();
  }

  async get(source: OpenSourceName, path: string, params: Record<string, string | number | undefined> = {}, opts: { snapshot?: boolean } = {}): Promise<OpenResult> {
    if (this.inCooldown(source)) throw new OpenSourceError("COOLDOWN", `${source} cooling down after HTTP 429`);
    const retries = this.o.retries ?? 2;
    const backoff = this.o.backoffMs ?? 1000;
    let lastErr: OpenSourceError | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) {
        this.stats.retries++;
        await this.sleep(backoff * 2 ** (attempt - 1));
      }
      await this.pace(source);
      await this.acquire();
      let res: Awaited<ReturnType<typeof openGet>>;
      try {
        this.stats.calls++;
        res = await openGet(this.fetchImpl, source, path, params, this.userAgent);
      } catch (e) {
        lastErr = new OpenSourceError("NETWORK", `${source} ${path}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      } finally {
        this.release();
      }
      if (res.status === 429) {
        this.stats.rateLimited++;
        lastErr = new OpenSourceError("HTTP", `${source} ${path}: HTTP 429`, 429);
        continue;
      }
      if (res.status >= 500) {
        lastErr = new OpenSourceError("HTTP", `${source} ${path}: HTTP ${res.status}`, res.status);
        continue;
      }
      if (res.status >= 400) {
        this.stats.errors++;
        this.stats.lastError = `${source} ${path}: HTTP ${res.status}`;
        throw new OpenSourceError("HTTP", this.stats.lastError, res.status);
      }
      this.stats.ok++;
      const snapshotId = opts.snapshot === false ? null : await this.snapshot(source, path, params, res.status, res.body);
      return { status: res.status, body: res.body, url: res.url, snapshotId };
    }
    this.stats.errors++;
    this.stats.lastError = lastErr?.message ?? "unknown";
    if (lastErr?.status === 429) {
      const until = this.now() + (this.o.cooldownMs ?? 120_000);
      this.cooldown.set(source, until);
      this.stats.cooldownUntil[source] = new Date(until).toISOString();
    }
    throw lastErr ?? new OpenSourceError("NETWORK", "unknown");
  }

  /** Raw-response cache: one ingest_snapshots row per request key whenever the body changed. */
  private async snapshot(source: OpenSourceName, path: string, params: Record<string, string | number | undefined>, status: number, body: unknown): Promise<string | null> {
    if (!this.o.db) return null;
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== "")) as Record<string, string | number>;
    const key = `${source}|${path}|${JSON.stringify(clean)}`;
    const hash = createHash("sha1").update(JSON.stringify(body ?? null)).digest("hex");
    if (this.lastHash.get(key) === hash) return null;
    this.lastHash.set(key, hash);
    if (this.lastHash.size > 5000) this.lastHash.clear();
    const [row] = await this.o.db
      .insert(ingestSnapshots)
      .values({ provider: source, endpoint: path, params: clean, httpStatus: status, body: (body ?? null) as object, calls: 1, fetchedAt: new Date(this.now()) })
      .returning({ id: ingestSnapshots.id });
    this.stats.snapshots++;
    return row?.id ?? null;
  }
}
