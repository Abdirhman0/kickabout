import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import type { Redis } from "ioredis";
import { CHANNELS, EVENT_TYPES, type EventEnvelope } from "@pw/contracts";
import { ingestSnapshots, makeEnvelope, replayRuns, type Db } from "@pw/db";
import { loadHistoricalBundle, parseAfFixtures, parseFdMatches, replayKeys, type ProviderFixture } from "@pw/providers";
import type { Logger } from "@pw/runtime";
import type { Normalizer } from "../normalize.ts";
import { stateAt, synthesize, type SynthFixture } from "./timeline.ts";

type Run = typeof replayRuns.$inferSelect;
type HistState = { fixtures: SynthFixture[]; lastHash: Map<string, string>; lastCp: Map<string, number>; lineupsSent: Set<string> };

/**
 * Replay engine (§6.6). Re-feeds data through the SAME normalizer with `source = "replay"` + `replay_run_id`,
 * so replay rows never touch live rows and every event carries `source: "replay"`.
 *  - historical: synthesized timeline from a bundle (StatsBomb offline bundle or a 2-call provider bundle);
 *    the state is a pure function of (now − started_at) × speed, so steps are idempotent and restart-safe.
 *  - recorded: re-feeds the ingest_snapshots of a UTC date at their original offsets × speed (cursor in Redis).
 */
export class ReplayEngine {
  private hist = new Map<string, HistState>();

  constructor(
    private readonly db: Db,
    private readonly redis: Redis,
    private readonly normalizer: Normalizer,
    private readonly now: () => Date = () => new Date(),
    private readonly log?: Logger,
  ) {}

  /** One engine step over all running runs. Returns the envelopes emitted. */
  async step(): Promise<EventEnvelope<unknown>[]> {
    const runs = await this.db.select().from(replayRuns).where(eq(replayRuns.status, "running"));
    for (const id of this.hist.keys()) if (!runs.some((r) => r.id === id)) this.hist.delete(id);
    const out: EventEnvelope<unknown>[] = [];
    for (const run of runs) {
      try {
        out.push(...(run.kind === "historical" ? await this.stepHistorical(run) : await this.stepRecorded(run)));
      } catch (e) {
        this.log?.error("replay step failed", { runId: run.id, e: String(e) });
        await this.finish(run, "failed");
      }
    }
    return out;
  }

  private matchSeconds(run: Run): number {
    return ((this.now().getTime() - run.startedAt.getTime()) / 1000) * run.speed;
  }

  private async loadHist(run: Run): Promise<HistState> {
    let st = this.hist.get(run.id);
    if (st) return st;
    const raw = await this.redis.get(replayKeys.fixtures(run.id));
    const ids = raw ? (JSON.parse(raw) as number[]) : undefined;
    const bundle = loadHistoricalBundle(run.sourceDate, ids);
    if (!bundle || !bundle.fixtures.length) throw new Error(`no historical bundle for ${run.sourceDate}`);
    st = { fixtures: synthesize(bundle.fixtures, bundle.timeline), lastHash: new Map(), lastCp: new Map(), lineupsSent: new Set() };
    this.hist.set(run.id, st);
    return st;
  }

  private async stepHistorical(run: Run): Promise<EventEnvelope<unknown>[]> {
    const st = await this.loadHist(run);
    const g = this.matchSeconds(run);
    const out: EventEnvelope<unknown>[] = [];
    let finished = 0;
    for (const fx of st.fixtures) {
      const s = stateAt(fx, g);
      if (s.finished) finished++;
      const hash = `${s.fixture.status}|${s.fixture.elapsed}|${s.fixture.homeGoals}|${s.fixture.awayGoals}|${s.eventCount}|${s.checkpoint}`;
      if (st.lastHash.get(fx.base.id) === hash) continue;
      const cpChanged = st.lastCp.get(fx.base.id) !== s.checkpoint;
      const sendLineups = !st.lineupsSent.has(fx.base.id);
      const pf: ProviderFixture = {
        ...s.fixture,
        details: {
          events: s.fixture.details!.events,
          lineups: sendLineups ? s.fixture.details!.lineups : [],
          stats: cpChanged ? s.fixture.details!.stats : [],
        },
      };
      out.push(...(await this.normalizer.apply(pf, { source: "replay", replayRunId: run.id, sample: cpChanged, now: this.now(), kickoffUtc: run.startedAt })));
      st.lastHash.set(fx.base.id, hash);
      st.lastCp.set(fx.base.id, s.checkpoint);
      st.lineupsSent.add(fx.base.id);
    }
    if (finished === st.fixtures.length) await this.finish(run, "finished");
    return out;
  }

  private async stepRecorded(run: Run): Promise<EventEnvelope<unknown>[]> {
    const from = new Date(`${run.sourceDate}T00:00:00Z`);
    const to = new Date(from.getTime() + 86400e3);
    const snaps = await this.db
      .select({ id: ingestSnapshots.id, fetchedAt: ingestSnapshots.fetchedAt })
      .from(ingestSnapshots)
      .where(
        and(
          gte(ingestSnapshots.fetchedAt, from),
          lt(ingestSnapshots.fetchedAt, to),
          eq(ingestSnapshots.httpStatus, 200),
          inArray(ingestSnapshots.endpoint, ["/fixtures", "/matches"]),
        ),
      )
      .orderBy(asc(ingestSnapshots.fetchedAt), asc(ingestSnapshots.id));
    if (!snaps.length) throw new Error(`no recorded snapshots for ${run.sourceDate}`);
    const t0 = snaps[0]!.fetchedAt.getTime();
    const virtualMs = (this.now().getTime() - run.startedAt.getTime()) * run.speed;
    let cursor = Number((await this.redis.get(replayKeys.cursor(run.id))) ?? 0);
    const out: EventEnvelope<unknown>[] = [];
    while (cursor < snaps.length && snaps[cursor]!.fetchedAt.getTime() - t0 <= virtualMs) {
      const [snap] = await this.db.select().from(ingestSnapshots).where(eq(ingestSnapshots.id, snaps[cursor]!.id));
      const list = snap!.provider === "footballdata" ? parseFdMatches(snap!.body) : parseAfFixtures(snap!.body);
      for (const pf of list) out.push(...(await this.normalizer.apply(pf, { source: "replay", replayRunId: run.id, now: this.now() })));
      cursor++;
      await this.redis.set(replayKeys.cursor(run.id), String(cursor), "EX", 7 * 86400);
    }
    if (cursor >= snaps.length) await this.finish(run, "finished");
    return out;
  }

  private async finish(run: Run, status: "finished" | "failed"): Promise<void> {
    await this.db.update(replayRuns).set({ status, stoppedAt: this.now() }).where(and(eq(replayRuns.id, run.id), eq(replayRuns.status, "running")));
    this.hist.delete(run.id);
    const env = makeEnvelope({ type: EVENT_TYPES.devAlert, source: "replay", entityId: run.id, seq: 0, payload: { kind: `replay_${status}`, runId: run.id } });
    await this.redis.publish(CHANNELS.dev, JSON.stringify(env)).catch(() => 0);
  }
}
