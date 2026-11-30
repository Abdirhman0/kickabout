import { and, inArray, lt } from "drizzle-orm";
import type { Redis } from "ioredis";
import { FINISHED_STATUSES, LIVE_STATUSES, type EventEnvelope } from "@pw/contracts";
import { ingestSnapshots, type Db } from "@pw/db";
import type { OpenSources, ProviderFixture, TrackedCompetition } from "@pw/providers";
import type { Logger } from "@pw/runtime";
import type { Normalizer } from "../normalize.ts";
import { DEFAULT_CADENCE, fixtureKey, planOpenTasks, taskKey, type OpenCadence, type OpenFixtureState, type OpenTask } from "./cadence.ts";

export const OPEN_KEYS = {
  ftDone: "open:ftdone",
  status: "ingest:open:status",
} as const;

export type OpenIngestDeps = {
  db: Db;
  redis: Redis;
  sources: OpenSources;
  normalizer: Normalizer;
  log: Logger;
  now?: () => Date;
  cadence?: OpenCadence;
  /** keep raw open-source snapshots this many days (default SNAPSHOT_KEEP_DAYS or 2) */
  snapshotKeepDays?: number;
};

export type OpenIngestStatus = {
  enabled: boolean;
  competitions: number;
  fixturesTracked: number;
  live: number;
  boardsFetched: number;
  summariesFetched: number;
  failures: number;
  lastTickAt: string | null;
  lastSweepDoneAt: string | null;
  pending: number;
  client: OpenSources["client"]["stats"];
};

/**
 * Key-less match ingestion (ESPN scoreboard + summary, TheSportsDB for Gulf leagues). Runs in the ingest LEADER only.
 * `tick()` plans due work (cadence.ts) and launches it detached; the OpenClient bounds concurrency (≤ 4) and paces
 * TheSportsDB. Results go through the same Normalizer → outbox → realtime path as API-Football (goal.scored etc.).
 */
export class OpenIngest {
  readonly fixtures = new Map<string, OpenFixtureState>();
  readonly boardAt = new Map<string, number>();
  readonly summaryAt = new Map<string, number>();
  readonly ftDone = new Set<string>();
  private readonly pending = new Map<string, Promise<void>>();
  private loaded = false;
  private readonly now: () => Date;
  private readonly comps: Map<string, TrackedCompetition>;
  /** envelopes emitted by the latest finished tasks (tests read them) */
  readonly emitted: EventEnvelope<unknown>[] = [];
  private counters = { boards: 0, summaries: 0, failures: 0 };
  private lastTickAt: Date | null = null;
  private lastSweepDoneAt: Date | null = null;
  private lastPruneAt = 0;

  constructor(private readonly d: OpenIngestDeps) {
    this.now = d.now ?? (() => new Date());
    this.comps = new Map(d.sources.competitions.map((c) => [c.key, c]));
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const done = await this.d.redis.hgetall(OPEN_KEYS.ftDone);
    for (const k of Object.keys(done)) this.ftDone.add(k);
  }

  plan(): OpenTask[] {
    return planOpenTasks({
      now: this.now().getTime(),
      comps: this.d.sources.competitions,
      boardAt: this.boardAt,
      fixtures: this.fixtures,
      summaryAt: this.summaryAt,
      ftDone: this.ftDone,
      pending: new Set(this.pending.keys()),
      cadence: this.d.cadence ?? DEFAULT_CADENCE,
    });
  }

  /** Plans and launches due tasks (non-blocking). Returns the launched tasks. */
  async tick(): Promise<OpenTask[]> {
    if (!this.d.sources.enabled) return [];
    await this.load();
    this.lastTickAt = this.now();
    const tasks = this.plan();
    for (const t of tasks) {
      const k = taskKey(t);
      // mark the start now so the next tick does not plan the same board while it waits for a slot
      if (t.kind === "board") this.boardAt.set(`${t.comp.key}|${t.date}`, this.now().getTime());
      else this.summaryAt.set(fixtureKey(t.comp.provider, t.eventId), this.now().getTime());
      const p = this.run(t).finally(() => this.pending.delete(k));
      this.pending.set(k, p);
    }
    await this.maybePrune();
    await this.publishStatus();
    return tasks;
  }

  /** Waits for every running task (tests, graceful stop). */
  async drain(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending.values()]);
    if (!this.plan().some((t) => t.kind === "board" && t.reason === "sweep")) this.lastSweepDoneAt ??= this.now();
  }

  private track(pf: ProviderFixture, comp: TrackedCompetition, date: string | null): void {
    const k = fixtureKey(pf.provider, pf.id);
    const prev = this.fixtures.get(k);
    this.fixtures.set(k, {
      provider: comp.provider, id: pf.id, compKey: comp.key, date: date ?? prev?.date ?? pf.kickoffUtc.slice(0, 10), status: pf.status,
      kickoffMs: Date.parse(pf.kickoffUtc),
    });
  }

  /** Normalization is serialised (fetches stay concurrent): avoids two transactions creating the same new team. */
  private applyChain: Promise<void> = Promise.resolve();
  private apply(list: ProviderFixture[]): Promise<void> {
    const next = this.applyChain.then(() => this.applyNow(list));
    this.applyChain = next.catch(() => undefined);
    return next;
  }

  private async applyNow(list: ProviderFixture[]): Promise<void> {
    for (const pf of list) {
      try {
        this.emitted.push(...(await this.d.normalizer.apply(pf, { source: "live", replayRunId: null, now: this.now() })));
      } catch (e) {
        this.counters.failures++;
        this.d.log.error("open normalize failed", { provider: pf.provider, id: pf.id, e: String(e) });
      }
    }
    if (this.emitted.length > 5000) this.emitted.splice(0, this.emitted.length - 5000);
  }

  private async run(t: OpenTask): Promise<void> {
    try {
      if (t.kind === "board") {
        const res = t.comp.provider === "espn" ? await this.d.sources.espn.scoreboard(t.comp, t.date) : await this.d.sources.thesportsdb.eventsDay(t.comp, t.date);
        this.counters.boards++;
        for (const pf of res.fixtures) this.track(pf, t.comp, t.date);
        await this.apply(res.fixtures);
      } else {
        const fk = fixtureKey(t.comp.provider, t.eventId);
        const detail = await this.d.sources.espn.summary(t.comp, t.eventId).catch((e: unknown) => {
          // a final summary that keeps failing is given up after 3 attempts (the board already has score + goals)
          const n = (this.ftFailures.get(fk) ?? 0) + 1;
          this.ftFailures.set(fk, n);
          if (t.reason === "ft" && n >= 3) void this.markFtDone(fk);
          throw e;
        });
        this.counters.summaries++;
        if (!detail) {
          if (t.reason === "ft") await this.markFtDone(fk);
          return;
        }
        this.track(detail, t.comp, null);
        await this.apply([detail]);
        if (FINISHED_STATUSES.includes(detail.status)) await this.markFtDone(fk);
      }
    } catch (e) {
      this.counters.failures++;
      this.d.log.warn("open task failed", { task: taskKey(t), e: String(e) });
    }
  }

  private readonly ftFailures = new Map<string, number>();
  private async markFtDone(k: string): Promise<void> {
    this.ftDone.add(k);
    await this.d.redis.hset(OPEN_KEYS.ftDone, k, String(this.now().getTime()));
  }

  /** Hourly: drop open-source raw snapshots older than N days and FT markers older than 4 days. */
  private async maybePrune(): Promise<void> {
    const now = this.now().getTime();
    if (now - this.lastPruneAt < 3600_000) return;
    this.lastPruneAt = now;
    await this.prune(now);
  }

  async prune(now = this.now().getTime()): Promise<number> {
    const days = this.d.snapshotKeepDays ?? Number(process.env.SNAPSHOT_KEEP_DAYS ?? 2);
    const del = await this.d.db
      .delete(ingestSnapshots)
      .where(and(inArray(ingestSnapshots.provider, ["espn", "thesportsdb"]), lt(ingestSnapshots.fetchedAt, new Date(now - days * 86400_000))))
      .returning({ id: ingestSnapshots.id });
    const done = await this.d.redis.hgetall(OPEN_KEYS.ftDone);
    const old = Object.entries(done).filter(([, v]) => now - Number(v) > 4 * 86400_000).map(([k]) => k);
    if (old.length) await this.d.redis.hdel(OPEN_KEYS.ftDone, ...old);
    for (const k of old) this.ftDone.delete(k);
    // forget fixtures that left the polled window
    for (const [k, f] of this.fixtures) if (now - f.kickoffMs > 3 * 86400_000) this.fixtures.delete(k);
    return del.length;
  }

  status(): OpenIngestStatus {
    let live = 0;
    for (const f of this.fixtures.values()) if (LIVE_STATUSES.includes(f.status)) live++;
    return {
      enabled: this.d.sources.enabled,
      competitions: this.comps.size,
      fixturesTracked: this.fixtures.size,
      live,
      boardsFetched: this.counters.boards,
      summariesFetched: this.counters.summaries,
      failures: this.counters.failures,
      lastTickAt: this.lastTickAt?.toISOString() ?? null,
      lastSweepDoneAt: this.lastSweepDoneAt?.toISOString() ?? null,
      pending: this.pending.size,
      client: this.d.sources.client.stats,
    };
  }

  private async publishStatus(): Promise<void> {
    await this.d.redis.set(OPEN_KEYS.status, JSON.stringify(this.status()), "EX", 300).catch(() => null);
  }
}
