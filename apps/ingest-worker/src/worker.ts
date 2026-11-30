import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { Worker, type Job } from "bullmq";
import {
  CHANNELS, EVENT_TYPES, FINISHED_STATUSES, QUEUES, type EventEnvelope, type IngestManualJob,
} from "@pw/contracts";
import { fixtures, follows, leagues, leagueTeams, makeEnvelope, showcaseWindows, startOutboxPublisher, teams, type Db } from "@pw/db";
import {
  buildBudgetStatus, INGEST_KEYS, startReplayRun, LEAGUE_TIER_RANK, parseAfFixtures, saveHistoricalBundle, utcDay, type CallCtx, type ProviderFixture,
  type OpenSources, type Providers,
} from "@pw/providers";
import type { Logger } from "@pw/runtime";
import { EntityResolver } from "./entities.ts";
import { LogoCache, type LogoCacheOptions } from "./logos.ts";
import { Normalizer } from "./normalize.ts";
import { ReplayEngine } from "./replay/engine.ts";
import { decideSchedule, prioritySet, type ShowcaseState } from "./scheduler.ts";
import { OpenIngest } from "./open/ingest.ts";

export type IngestDeps = {
  db: Db;
  redis: Redis;
  providers: Providers;
  log: Logger;
  now?: () => Date;
  /** BullMQ connection options (defaults to REDIS_URL). */
  bullConnection?: { url: string };
  /** Key-less match sources (ESPN, TheSportsDB) — v2 Phase C. Omitted → only the API-Football path runs. */
  open?: OpenSources | null;
  /** logo cache overrides (tests: fake fetch / storage) */
  logos?: LogoCacheOptions;
};

/** Everything the ingest LEADER runs: auto scheduler, reference fetches, showcase windows, manual queue, replay engine, outbox. */
export class IngestWorker {
  readonly normalizer: Normalizer;
  readonly replay: ReplayEngine;
  readonly logos: LogoCache;
  readonly open: OpenIngest | null;
  private stops: (() => void | Promise<void>)[] = [];
  private busy = false;
  private readonly now: () => Date;

  constructor(private readonly d: IngestDeps) {
    this.now = d.now ?? (() => new Date());
    const resolver = new EntityResolver();
    this.normalizer = new Normalizer(d.db, resolver);
    const tsdb = d.open?.thesportsdb;
    this.logos = new LogoCache(d.db, d.redis, d.providers.configured, d.log, {
      searchBadge: tsdb ? (name, country) => tsdb.searchBadge(name, country) : null,
      ...d.logos,
    });
    resolver.onNewLogo = (kind, provider, providerId, entityId, url) => this.logos.enqueue(kind, provider, providerId, entityId, url);
    resolver.onMissingLogo = (entityId, name, country) => this.logos.enqueueSearch(entityId, name, country);
    this.open = d.open ? new OpenIngest({ db: d.db, redis: d.redis, sources: d.open, normalizer: this.normalizer, log: d.log, now: this.now }) : null;
    this.replay = new ReplayEngine(d.db, d.redis, this.normalizer, this.now, d.log);
  }

  // ── live tick (§6.3) ──────────────────────────────────────────────────────
  private async followedSets() {
    const fx = await this.d.db
      .select({ af: fixtures.afFixtureId, n: sql<number>`count(*)::int` })
      .from(follows)
      .innerJoin(fixtures, and(eq(follows.entityType, "fixture"), eq(follows.entityId, fixtures.id)))
      .groupBy(fixtures.afFixtureId);
    const tm = await this.d.db
      .select({ af: teams.afTeamId, n: sql<number>`count(*)::int` })
      .from(follows)
      .innerJoin(teams, and(eq(follows.entityType, "team"), eq(follows.entityId, teams.id)))
      .groupBy(teams.afTeamId);
    return {
      fixtures: new Map(fx.filter((r) => r.af !== null).map((r) => [String(r.af), r.n])),
      teams: new Map(tm.filter((r) => r.af !== null).map((r) => [String(r.af), r.n])),
    };
  }

  /** Filter to TRACKED_LEAGUE_IDS + followed fixtures/teams (in normalization, not in the request). */
  async relevant(list: ProviderFixture[]): Promise<{ list: ProviderFixture[]; followers: Map<string, number> }> {
    const tracked = new Set(this.d.providers.config.trackedLeagueIds);
    const f = await this.followedSets();
    const followers = new Map<string, number>();
    const out = list.filter((x) => {
      const n = (f.fixtures.get(x.id) ?? 0) + (f.teams.get(x.home.id) ?? 0) + (f.teams.get(x.away.id) ?? 0);
      followers.set(x.id, n);
      return x.provider !== "apifootball" || (x.league.afId !== null && tracked.has(x.league.afId)) || n > 0;
    });
    return { list: out, followers };
  }

  private async applyAll(list: ProviderFixture[]): Promise<EventEnvelope<unknown>[]> {
    const out: EventEnvelope<unknown>[] = [];
    for (const pf of list) {
      try {
        out.push(...(await this.normalizer.apply(pf, { source: "live", replayRunId: null, now: this.now() })));
      } catch (e) {
        this.d.log.error("normalize failed", { id: pf.id, e: String(e) });
      }
    }
    return out;
  }

  /** One tick = fetchLive (1 call) + fetchDetails(priority set ≤ 20) (1 call). */
  async tick(ctx: CallCtx, withDetails = true): Promise<EventEnvelope<unknown>[]> {
    const p = this.d.providers.primary;
    const live = await p.fetchLive(ctx);
    const { list, followers } = await this.relevant(live);
    const out = await this.applyAll(list);
    if (withDetails && list.length) {
      const ids = prioritySet(
        list.map((x) => ({ id: x.id, followers: followers.get(x.id) ?? 0, leagueAfId: x.league.afId, kickoffUtc: x.kickoffUtc })),
        this.d.providers.config.featuredLeagueIds,
        LEAGUE_TIER_RANK,
      );
      out.push(...(await this.applyAll(await p.fetchDetails(ids, ctx))));
    }
    await this.d.redis.set(INGEST_KEYS.lastTickAt, this.now().toISOString());
    await this.publishBudget();
    return out;
  }

  async publishBudget(): Promise<void> {
    const status = await buildBudgetStatus(this.d.db, this.d.redis, this.d.providers.ledger, this.d.providers.configured, this.now());
    const env = makeEnvelope({ type: EVENT_TYPES.devBudget, source: "manual", entityId: "budget", seq: 0, payload: status });
    await this.d.redis.publish(CHANNELS.dev, JSON.stringify(env));
  }

  // ── automatic scheduler (§6.4), every 30 s ────────────────────────────────
  async schedulerCheck(): Promise<void> {
    if (!this.d.providers.configured) return;
    const now = this.now();
    await this.showcaseCheck();
    const dayStart = new Date(`${utcDay(now)}T00:00:00Z`);
    const tracked = this.d.providers.config.trackedLeagueIds;
    const today = await this.d.db
      .select({ k: fixtures.kickoffUtc })
      .from(fixtures)
      .innerJoin(leagues, eq(leagues.id, fixtures.leagueId))
      .where(
        and(
          eq(fixtures.source, "live"),
          gte(fixtures.kickoffUtc, new Date(dayStart.getTime() - 3 * 3600e3)),
          lt(fixtures.kickoffUtc, new Date(dayStart.getTime() + 86400e3)),
          tracked.length ? inArray(leagues.afLeagueId, tracked) : undefined,
        ),
      );
    const pools = await this.d.providers.ledger.status(utcDay(now));
    const autoLive = pools.find((x) => x.pool === "auto_live")!;
    const showcases = (await this.d.db.select().from(showcaseWindows).where(inArray(showcaseWindows.status, ["scheduled", "active"]))) as ShowcaseState[];
    const decision = decideSchedule({ now, kickoffs: today.map((r) => r.k), autoLive, showcases });
    if (decision.mode === "none") {
      await this.d.redis.del(INGEST_KEYS.nextTickAt);
      return;
    }
    const last = await this.d.redis.get(INGEST_KEYS.lastTickAt);
    const due = !last || now.getTime() - Date.parse(last) >= decision.intervalMs;
    await this.d.redis.set(INGEST_KEYS.nextTickAt, new Date((last ? Date.parse(last) : now.getTime()) + decision.intervalMs).toISOString());
    if (!due) return;
    await this.tick(decision.mode === "showcase" ? { pool: "auto_live", showcaseWindowId: decision.showcaseId } : { pool: "auto_live" });
  }

  /** Showcase windows: scheduled → active at start; active → done at end (unused reserve released). */
  async showcaseCheck(): Promise<void> {
    const now = this.now();
    const rows = await this.d.db.select().from(showcaseWindows).where(inArray(showcaseWindows.status, ["scheduled", "active"]));
    for (const w of rows) {
      const end = w.startUtc.getTime() + w.durationMin * 60_000;
      if (now.getTime() >= end) {
        await this.d.providers.ledger.releaseShowcase(w.reserveCalls - w.usedCalls);
        await this.d.db.update(showcaseWindows).set({ status: "done" }).where(eq(showcaseWindows.id, w.id));
      } else if (w.status === "scheduled" && now.getTime() >= w.startUtc.getTime()) {
        await this.d.db.update(showcaseWindows).set({ status: "active" }).where(eq(showcaseWindows.id, w.id));
      }
    }
  }

  /** Reference fetch (§6.4): 00:05 UTC today, 12:00 UTC tomorrow (1 call each; retries use the remaining reference calls). */
  async referenceCheck(): Promise<void> {
    if (!this.d.providers.configured) return;
    const now = this.now();
    const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
    const targets: string[] = [];
    if (mins >= 5) targets.push(utcDay(now));
    if (mins >= 12 * 60) targets.push(utcDay(new Date(now.getTime() + 86400e3)));
    for (const date of targets) {
      if (await this.d.redis.get(`ingest:ref:${date}`)) continue;
      if (await this.d.redis.get(`ingest:ref:backoff:${date}`)) continue;
      try {
        await this.reference(date, { pool: "auto_reference" });
        await this.d.redis.set(`ingest:ref:${date}`, now.toISOString(), "EX", 3 * 86400);
      } catch (e) {
        this.d.log.warn("reference fetch failed", { date, e: String(e) });
        await this.d.redis.set(`ingest:ref:backoff:${date}`, "1", "EX", 600);
      }
    }
  }

  async reference(date: string, ctx: CallCtx): Promise<number> {
    const list = await this.d.providers.primary.fetchByDate(date, ctx);
    const { list: rel } = await this.relevant(list);
    await this.applyAll(rel);
    return rel.length;
  }

  // ── manual queue (§6.5) ────────────────────────────────────────────────────
  async handleManual(job: IngestManualJob): Promise<Record<string, unknown>> {
    const ctx: CallCtx = { pool: "manual" };
    const p = this.d.providers.primary;
    switch (job.kind) {
      case "live":
        return { envelopes: (await this.tick(ctx, true)).length };
      case "scores":
        return { envelopes: (await this.tick(ctx, false)).length };
      case "details": {
        const out = await this.applyAll(await p.fetchDetails(job.params.ids ?? [], ctx));
        await this.publishBudget();
        return { envelopes: out.length };
      }
      case "reference": {
        if (job.params.leagueId && job.params.season) {
          const list = await p.fetchLeagueTeams(job.params.leagueId, job.params.season, ctx);
          await this.d.db.transaction(async (tx) => {
            const leagueUuid = await this.normalizer.resolver.lookup(tx, p.name, "league", job.params.leagueId!);
            for (const t of list) {
              const teamId = await this.normalizer.resolver.team(tx, p.name, t, null);
              if (leagueUuid) await tx.insert(leagueTeams).values({ leagueId: leagueUuid, teamId, season: job.params.season! }).onConflictDoNothing();
            }
          });
          await this.publishBudget();
          return { teams: list.length };
        }
        const n = await this.reference(job.params.date ?? utcDay(this.now()), ctx);
        await this.publishBudget();
        return { fixtures: n };
      }
      case "historical-build":
        return this.buildHistorical(job);
    }
  }

  /** Historical replay with a provider key (§6.6): 2 manual calls → bundle in $DATA_DIR/historical/<date> → replay run. */
  async buildHistorical(job: IngestManualJob): Promise<Record<string, unknown>> {
    const date = job.params.date!;
    const c = this.d.providers.client;
    const dateRes = await c.call("apifootball", "manual", "/fixtures", { date });
    const tracked = new Set(this.d.providers.config.trackedLeagueIds);
    const all = parseAfFixtures(dateRes.body);
    const want = job.params.fixtureIds?.length ? new Set(job.params.fixtureIds.map(String)) : null;
    const ids = all
      .filter((f) => FINISHED_STATUSES.includes(f.status) && (want ? want.has(f.id) : f.league.afId !== null && tracked.has(f.league.afId)))
      .slice(0, 20)
      .map((f) => f.id);
    if (!ids.length) throw new Error(`no finished tracked fixtures on ${date}`);
    const idsRes = await c.call("apifootball", "manual", "/fixtures", { ids: ids.join("-") });
    saveHistoricalBundle(date, idsRes.body, dateRes.body);
    const runId = await startReplayRun(this.d.db, this.d.redis, { kind: "historical", date, speed: job.params.speed ?? 6 });
    await this.publishBudget();
    return { runId, fixtures: ids.length };
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────
  private every(name: string, ms: number, fn: () => Promise<unknown>): void {
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await fn();
      } catch (e) {
        this.d.log.error(`${name} failed`, { e: String(e) });
      } finally {
        running = false;
      }
    };
    const t = setInterval(run, ms);
    void run();
    this.stops.push(() => clearInterval(t));
  }

  /** Starts all leader loops. */
  start(opts: { replayTickMs?: number; schedulerMs?: number; manualQueue?: boolean; openTickMs?: number } = {}): void {
    if (this.busy) return;
    this.busy = true;
    this.stops.push(startOutboxPublisher(this.d.db, this.d.redis, { onError: (e) => this.d.log.error("outbox", { e: String(e) }) }));
    this.every("scheduler", opts.schedulerMs ?? 30_000, async () => {
      await this.schedulerCheck();
      await this.referenceCheck();
    });
    this.every("replay", opts.replayTickMs ?? 1000, () => this.replay.step());
    if (this.open && this.d.open?.enabled) {
      const open = this.open;
      this.every("open", opts.openTickMs ?? 5000, () => open.tick());
      void this.logos.backfill().catch((e) => this.d.log.warn("logo backfill failed", { e: String(e) }));
    }
    if (opts.manualQueue !== false) {
      const url = this.d.bullConnection?.url ?? process.env.REDIS_URL ?? "redis://localhost:6379";
      const worker = new Worker<IngestManualJob>(QUEUES.ingestManual, async (j: Job<IngestManualJob>) => this.handleManual(j.data), {
        connection: { url, maxRetriesPerRequest: null },
        concurrency: 1,
      });
      worker.on("failed", (j, e) => this.d.log.warn("manual job failed", { id: j?.id, kind: j?.data.kind, e: String(e) }));
      this.stops.push(() => worker.close());
    }
    this.d.log.info("ingest leader loops started", {
      providerConfigured: this.d.providers.configured, openSources: this.d.open?.enabled ?? false, competitions: this.d.open?.competitions.length ?? 0,
    });
  }

  async stop(): Promise<void> {
    const s = this.stops;
    this.stops = [];
    this.busy = false;
    for (const f of s) await f();
    await this.open?.drain();
  }
}
