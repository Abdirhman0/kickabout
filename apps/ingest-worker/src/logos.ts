import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import { leagues, teams, type Db } from "@pw/db";
import { fetchMedia, type FetchLike, type XrefProvider } from "@pw/providers";
import { storage, type Logger } from "@pw/runtime";

type Job = { kind: "team" | "league"; provider: XrefProvider; providerId: string; entityId: string; url: string };

/**
 * Logo caching (§6.7): provider logo URLs are downloaded ONCE into MinIO `logos/{provider}/{id}.png` and served from our
 * domain (teams.logo_key / leagues.logo_key). Only active when a provider key exists (no key → nothing is fetched and the
 * logo stays null; the UI renders generated crests). Media requests do not use the call ledger (VERIFY unresolved without
 * a key); a daily cap (LOGO_DAILY_CAP, default 60) bounds them.
 */
export class LogoCache {
  private queue: Job[] = [];
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly redis: Redis,
    readonly enabled: boolean,
    private readonly log?: Logger,
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
    private readonly dailyCap = Number(process.env.LOGO_DAILY_CAP ?? 60),
  ) {}

  enqueue(kind: Job["kind"], provider: XrefProvider, providerId: string, entityId: string, url: string): void {
    if (!this.enabled || provider === "statsbomb") return;
    this.queue.push({ kind, provider, providerId, entityId, url });
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const j = this.queue.shift()!;
        const key = `logos/${j.provider}/${j.kind === "league" ? "league-" : ""}${j.providerId}.png`;
        try {
          if (!(await storage.exists(key))) {
            const day = new Date().toISOString().slice(0, 10);
            const n = await this.redis.incr(`logos:count:${day}`);
            await this.redis.expire(`logos:count:${day}`, 2 * 86400);
            if (n > this.dailyCap) continue;
            const media = await fetchMedia(this.fetchImpl, j.url);
            if (!media || media.status !== 200) continue;
            await storage.put(key, media.bytes, media.contentType, { CacheControl: "public, max-age=604800" });
          }
          if (j.kind === "team") await this.db.update(teams).set({ logoKey: key }).where(eq(teams.id, j.entityId));
          else await this.db.update(leagues).set({ logoKey: key }).where(eq(leagues.id, j.entityId));
        } catch (e) {
          this.log?.warn("logo cache failed", { key, e: String(e) });
        }
      }
    } finally {
      this.running = false;
    }
  }
}
