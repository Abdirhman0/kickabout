import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Redis } from "ioredis";
import { entityXref, leagues, teams, type Db } from "@pw/db";
import { fetchMedia, isOpenProvider, type FetchLike, type XrefProvider } from "@pw/providers";
import { storage, type Logger } from "@pw/runtime";

type Job =
  | { op: "download"; kind: "team" | "league"; provider: XrefProvider; providerId: string; entityId: string; url: string }
  | { op: "search"; entityId: string; name: string; country: string | null };

/** Minimal storage surface (tests inject a fake). */
export type LogoStorage = Pick<typeof storage, "exists" | "put">;
/** TheSportsDB badge lookup (open sources only). */
export type BadgeSearch = (name: string, country: string | null) => Promise<{ id: string; badge: string } | null>;

export type LogoCacheOptions = {
  fetchImpl?: FetchLike;
  dailyCap?: number;
  openDailyCap?: number;
  storage?: LogoStorage;
  searchBadge?: BadgeSearch | null;
};

/**
 * Logo caching (§6.7 + v2 Phase C): provider logo URLs are downloaded ONCE into MinIO `logos/{provider}/{id}.png`
 * (leagues `league-{id}`) and served via `storage.publicUrl` (teams.logo_key / leagues.logo_key). The provider URL is
 * stored in `logo_url` first, so the API falls back to it when the download fails or has not happened yet.
 * API-Football logos: only with a key, `LOGO_DAILY_CAP` (60/day). Key-less sources (ESPN, TheSportsDB): always on,
 * `LOGO_DAILY_CAP_OPEN` (3000/day). Teams without any provider logo get one TheSportsDB badge search (7-day negative cache).
 */
export class LogoCache {
  private queue: Job[] = [];
  private running = false;
  private readonly fetchImpl: FetchLike;
  private readonly store: LogoStorage;
  private readonly dailyCap: number;
  private readonly openDailyCap: number;
  searchBadge: BadgeSearch | null;
  /** resolves when the queue is drained (tests) */
  idle: Promise<void> = Promise.resolve();
  stats = { downloaded: 0, reused: 0, failed: 0, searched: 0, found: 0 };

  constructor(
    private readonly db: Db,
    private readonly redis: Redis,
    readonly enabled: boolean,
    private readonly log?: Logger,
    opts: LogoCacheOptions | FetchLike = {},
  ) {
    const o: LogoCacheOptions = typeof opts === "function" ? { fetchImpl: opts } : opts;
    this.fetchImpl = o.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.store = o.storage ?? storage;
    this.dailyCap = o.dailyCap ?? Number(process.env.LOGO_DAILY_CAP ?? 60);
    this.openDailyCap = o.openDailyCap ?? Number(process.env.LOGO_DAILY_CAP_OPEN ?? 3000);
    this.searchBadge = o.searchBadge ?? null;
  }

  enqueue(kind: "team" | "league", provider: XrefProvider, providerId: string, entityId: string, url: string): void {
    if (provider === "statsbomb") return;
    if (!isOpenProvider(provider) && !this.enabled) return;
    this.queue.push({ op: "download", kind, provider, providerId, entityId, url });
    this.kick();
  }

  enqueueSearch(entityId: string, name: string, country: string | null): void {
    if (!this.searchBadge) return;
    this.queue.push({ op: "search", entityId, name, country });
    this.kick();
  }

  /** Re-queues open-source teams/leagues that have a provider logo URL but no cached copy yet (after restarts / failures). */
  async backfill(limit = 1000): Promise<number> {
    const open = inArray(entityXref.provider, ["espn", "thesportsdb"]);
    const t = await this.db
      .select({ id: teams.id, url: teams.logoUrl, provider: entityXref.provider, pid: entityXref.providerId })
      .from(teams)
      .innerJoin(entityXref, and(eq(entityXref.entityId, teams.id), eq(entityXref.entityType, "team"), open))
      .where(and(isNull(teams.logoKey), isNotNull(teams.logoUrl)))
      .limit(limit);
    const l = await this.db
      .select({ id: leagues.id, url: leagues.logoUrl, provider: entityXref.provider, pid: entityXref.providerId })
      .from(leagues)
      .innerJoin(entityXref, and(eq(entityXref.entityId, leagues.id), eq(entityXref.entityType, "league"), open))
      .where(and(isNull(leagues.logoKey), isNotNull(leagues.logoUrl)))
      .limit(limit);
    for (const r of t) {
      // a badge found by the TheSportsDB fallback is not named after the ESPN id
      const provider: XrefProvider = /thesportsdb/.test(r.url!) && r.provider !== "thesportsdb" ? "thesportsdb" : (r.provider as XrefProvider);
      const pid = provider === r.provider ? r.pid : `team-${r.id}`;
      this.queue.push({ op: "download", kind: "team", provider, providerId: pid, entityId: r.id, url: r.url! });
    }
    for (const r of l) this.queue.push({ op: "download", kind: "league", provider: r.provider as XrefProvider, providerId: r.pid, entityId: r.id, url: r.url! });
    if (t.length || l.length) this.kick();
    return t.length + l.length;
  }

  private kick(): void {
    if (this.running) return;
    this.idle = this.drain();
  }

  private async capOk(open: boolean): Promise<boolean> {
    const day = new Date().toISOString().slice(0, 10);
    const k = `logos:count:${open ? "open:" : ""}${day}`;
    const n = await this.redis.incr(k);
    await this.redis.expire(k, 2 * 86400);
    return n <= (open ? this.openDailyCap : this.dailyCap);
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const j = this.queue.shift()!;
        try {
          if (j.op === "search") await this.search(j);
          else await this.download(j);
        } catch (e) {
          this.stats.failed++;
          this.log?.warn("logo cache failed", { job: j.op, e: String(e) });
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async download(j: Extract<Job, { op: "download" }>): Promise<void> {
    const key = `logos/${j.provider}/${j.kind === "league" ? "league-" : ""}${j.providerId}.png`;
    if (await this.store.exists(key)) {
      this.stats.reused++;
    } else {
      if (!(await this.capOk(isOpenProvider(j.provider)))) return;
      const media = await fetchMedia(this.fetchImpl, j.url);
      if (!media || media.status !== 200 || !media.bytes.length) {
        // fallback: logo_url (provider URL) stays in place and is served instead
        this.stats.failed++;
        return;
      }
      await this.store.put(key, media.bytes, media.contentType, { CacheControl: "public, max-age=604800" });
      this.stats.downloaded++;
    }
    if (j.kind === "team") await this.db.update(teams).set({ logoKey: key }).where(eq(teams.id, j.entityId));
    else await this.db.update(leagues).set({ logoKey: key }).where(eq(leagues.id, j.entityId));
  }

  private async search(j: Extract<Job, { op: "search" }>): Promise<void> {
    const neg = `logos:nobadge:${j.name.toLowerCase()}`;
    if (await this.redis.get(neg)) return;
    this.stats.searched++;
    const hit = await this.searchBadge!(j.name, j.country);
    if (!hit) {
      await this.redis.set(neg, "1", "EX", 7 * 86400);
      return;
    }
    this.stats.found++;
    await this.db.update(teams).set({ logoUrl: hit.badge }).where(and(eq(teams.id, j.entityId), isNull(teams.logoUrl)));
    await this.download({ op: "download", kind: "team", provider: "thesportsdb", providerId: hit.id, entityId: j.entityId, url: hit.badge });
  }
}
