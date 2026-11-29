import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import {
  CHANNELS, EVENT_TYPES, STREAMS, type EventEnvelope, type EventSource, type FixtureEvent, type FixtureUpdatedPayload, type GoalPayload,
} from "@pw/contracts";
import {
  bumpFixtureSeq, enqueueOutbox, fixtureEvents, fixtureLineups, fixtureStatSamples, fixtureStats, fixtures, makeEnvelope, teams, venues,
  type Db, type DbOrTx, type Point,
} from "@pw/db";
import { isOpenProvider, type ProviderFixture, type ProviderStat } from "@pw/providers";
import { summaryById } from "@pw/providers/readmodel";
import { deferLogos, EntityResolver } from "./entities.ts";
import { resolveGeo } from "./geo.ts";

export type ApplyCtx = {
  source: "live" | "replay";
  replayRunId: string | null;
  /** Write a fixture_stat_samples row when the fixture carries statistics (one per details fetch). Default true. */
  sample?: boolean;
  now?: Date;
  /** Override kickoff (replay timelines kick off at T0). */
  kickoffUtc?: Date;
};
export type { FixtureUpdatedPayload };

export const dedupeKey = (fixtureId: string, e: { minute: number; extra: number | null; type: string; detail: string; player: string }) =>
  createHash("sha1").update(`${fixtureId}|${e.minute}|${e.extra ?? ""}|${e.type}|${e.detail}|${e.player}`).digest("hex");

/** Provider fixture id → value stored in fixtures.af_fixture_id (unique per source/run; non-AF live ids are negated). */
function storedFixtureId(pf: ProviderFixture, source: "live" | "replay"): number | null {
  if (isOpenProvider(pf.provider)) return null; // open sources: (provider, provider_fixture_id)
  const n = Number.parseInt(pf.id, 10);
  if (!Number.isFinite(n)) throw new Error(`non-numeric provider fixture id ${pf.id}`);
  return source === "live" && pf.provider !== "apifootball" ? -n : n;
}

/**
 * Normalization + diffing (§8.2). `apply()` upserts one provider fixture in ONE transaction:
 * fixture row, events (dedupe_key), stats (+ sample), lineups, then `bumpFixtureSeq` + outbox rows.
 * Each emitted envelope gets its own seq so every room sees a contiguous sequence.
 */
export class Normalizer {
  readonly resolver: EntityResolver;
  constructor(
    private readonly db: Db,
    resolver?: EntityResolver,
  ) {
    this.resolver = resolver ?? new EntityResolver();
  }

  async apply(pf: ProviderFixture, ctx: ApplyCtx): Promise<EventEnvelope<unknown>[]> {
    try {
      return await deferLogos(() => this.db.transaction((tx) => this.applyTx(tx, pf, ctx)));
    } catch (e) {
      // a rolled-back tx may have cached ids of entities that no longer exist
      this.resolver.clearCache();
      throw e;
    }
  }

  private async applyTx(tx: DbOrTx, pf: ProviderFixture, ctx: ApplyCtx): Promise<EventEnvelope<unknown>[]> {
    const now = ctx.now ?? new Date();
    const r = this.resolver;
    const p = pf.provider;
    const leagueId = await r.league(tx, p, pf.league);
    const homeTeamId = await r.team(tx, p, pf.home, pf.league.country);
    const awayTeamId = await r.team(tx, p, pf.away, pf.league.country);
    const venue = await r.venue(tx, p, pf.venue);
    const afId = storedFixtureId(pf, ctx.source);
    const kickoff = ctx.kickoffUtc ?? new Date(pf.kickoffUtc);

    const open = isOpenProvider(p);
    const where = and(
      open ? and(eq(fixtures.provider, p), eq(fixtures.providerFixtureId, pf.id)) : eq(fixtures.afFixtureId, afId!),
      eq(fixtures.source, ctx.source),
      ctx.replayRunId ? eq(fixtures.replayRunId, ctx.replayRunId) : isNull(fixtures.replayRunId),
    );
    let [prev] = await tx.select().from(fixtures).where(where).limit(1).for("update");
    const created = !prev;
    if (!prev) {
      const [ins] = await tx
        .insert(fixtures)
        .values({
          afFixtureId: afId, source: ctx.source, replayRunId: ctx.replayRunId, leagueId, season: pf.league.season, round: pf.league.round,
          kickoffUtc: kickoff, status: "NS", elapsed: null, homeTeamId, awayTeamId, homeGoals: null, awayGoals: null, venueId: venue?.id ?? null,
          seq: 0, updatedAt: now,
          provider: open ? p : null, providerFixtureId: open ? pf.id : null,
        })
        .returning();
      prev = ins!;
      const geo = await this.geoFor(tx, prev.id, venue?.geom ?? null, homeTeamId, pf.league.country);
      if (geo) {
        await tx.update(fixtures).set({ geom: geo.geom, geoPrecision: geo.precision }).where(eq(fixtures.id, prev.id));
      }
    }
    const fixtureId = prev.id;
    const prevGoals: [number | null, number | null] = created ? [null, null] : [prev.homeGoals, prev.awayGoals];
    const changes: FixtureUpdatedPayload["changes"] = { created };
    if (prevGoals[0] !== pf.homeGoals || prevGoals[1] !== pf.awayGoals) changes.score = { from: prevGoals, to: [pf.homeGoals, pf.awayGoals] };
    if (created || prev.status !== pf.status) changes.status = { from: created ? null : prev.status, to: pf.status };
    if (created || prev.elapsed !== pf.elapsed) changes.elapsed = { from: created ? null : prev.elapsed, to: pf.elapsed };
    // open sources: provider labels / kickoff moves / head-to-head also count as changes
    const labelsChanged =
      open &&
      ((pf.statusLong ?? null) !== prev.statusLong ||
        (pf.minuteLabel ?? null) !== prev.minuteLabel ||
        kickoff.getTime() !== prev.kickoffUtc.getTime() ||
        (pf.h2h !== undefined && stable(pf.h2h ?? null) !== stable(prev.h2h ?? null)));

    const teamMap = new Map([
      [pf.home.id, homeTeamId],
      [pf.away.id, awayTeamId],
    ]);
    let newEvents: (typeof fixtureEvents.$inferSelect)[] = [];
    let statsChanged = false;
    let lineupsChanged = false;
    if (pf.details) {
      // events
      const rows: (typeof fixtureEvents.$inferInsert)[] = [];
      const seen = new Set<string>();
      for (const e of pf.details.events) {
        const teamId = teamMap.get(e.teamId);
        if (!teamId) continue;
        const key = dedupeKey(fixtureId, { minute: e.minute, extra: e.extra, type: e.type, detail: e.detail, player: e.playerId ?? e.playerName ?? "" });
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({
          fixtureId, minute: e.minute, extra: e.extra, teamId, type: e.type, detail: e.detail, comments: e.comments, dedupeKey: key,
          playerId: await r.player(tx, p, e.playerId, e.playerName, teamId), assistPlayerId: await r.player(tx, p, e.assistId, e.assistName, teamId),
          playerName: e.playerName, assistName: e.assistName,
        });
      }
      if (rows.length) newEvents = await tx.insert(fixtureEvents).values(rows).onConflictDoNothing({ target: fixtureEvents.dedupeKey }).returning();
      // open sources: events the provider no longer lists (VAR-cancelled goal, corrected minute) are pruned so that goal
      // ordinals stay right. Only when the list is non-empty or the score is 0-0 (some leagues ship no event data at all).
      const auth = pf.details.authoritativeTypes ?? [];
      if (open && auth.length && (rows.length > 0 || ((pf.homeGoals ?? 0) === 0 && (pf.awayGoals ?? 0) === 0))) {
        const keep = rows.filter((x) => auth.includes(x.type!)).map((x) => x.dedupeKey);
        await tx
          .delete(fixtureEvents)
          .where(
            and(
              eq(fixtureEvents.fixtureId, fixtureId),
              inArray(fixtureEvents.type, auth),
              keep.length ? notInArray(fixtureEvents.dedupeKey, keep) : undefined,
            ),
          );
      }

      // statistics
      const stats = pf.details.stats.filter((s) => teamMap.has(s.teamId));
      if (stats.length) {
        const existing = await tx.select().from(fixtureStats).where(eq(fixtureStats.fixtureId, fixtureId));
        const em = new Map(existing.map((s) => [`${s.teamId}|${s.key}`, s]));
        const upserts = stats.map((s) => ({ fixtureId, teamId: teamMap.get(s.teamId)!, key: s.key, valueNum: s.valueNum, valueText: s.valueText }));
        statsChanged = upserts.some((u) => {
          const o = em.get(`${u.teamId}|${u.key}`);
          return !o || o.valueNum !== u.valueNum || o.valueText !== u.valueText;
        });
        if (statsChanged)
          await tx
            .insert(fixtureStats)
            .values(upserts)
            .onConflictDoUpdate({
              target: [fixtureStats.fixtureId, fixtureStats.teamId, fixtureStats.key],
              set: { valueNum: sql`excluded.value_num`, valueText: sql`excluded.value_text` },
            });
        // open sources are polled often: one Pulse sample per actual stats change
        if (ctx.sample !== false && (!open || statsChanged)) {
          await tx.insert(fixtureStatSamples).values({ fixtureId, sampledAt: now, payload: samplePayload(pf.elapsed, stats, pf.home.id, pf.away.id) });
        }
      }

      // lineups
      for (const l of pf.details.lineups) {
        const teamId = teamMap.get(l.teamId);
        if (!teamId) continue;
        const playersJson = [];
        for (const pl of l.players)
          playersJson.push({ playerId: await r.player(tx, p, pl.id, pl.name, teamId), name: pl.name, number: pl.number, pos: pl.pos, grid: pl.grid, starter: pl.starter });
        const [old] = await tx
          .select()
          .from(fixtureLineups)
          .where(and(eq(fixtureLineups.fixtureId, fixtureId), eq(fixtureLineups.teamId, teamId)))
          .limit(1);
        if (old && old.formation === l.formation && old.coachName === l.coachName && stable(old.players) === stable(playersJson)) continue;
        lineupsChanged = true;
        await tx
          .insert(fixtureLineups)
          .values({ fixtureId, teamId, formation: l.formation, coachName: l.coachName, players: playersJson })
          .onConflictDoUpdate({
            target: [fixtureLineups.fixtureId, fixtureLineups.teamId],
            set: { formation: l.formation, coachName: l.coachName, players: playersJson },
          });
      }
    }

    const changed =
      created || !!changes.score || !!changes.status || !!changes.elapsed || newEvents.length > 0 || statsChanged || lineupsChanged || labelsChanged;
    if (!changed) return [];
    await tx
      .update(fixtures)
      .set({
        status: pf.status, elapsed: pf.elapsed, homeGoals: pf.homeGoals, awayGoals: pf.awayGoals, round: pf.league.round, kickoffUtc: kickoff,
        venueId: venue?.id ?? prev.venueId, updatedAt: now,
        ...(open
          ? { statusLong: pf.statusLong ?? null, minuteLabel: pf.minuteLabel ?? null, ...(pf.h2h !== undefined ? { h2h: pf.h2h ?? null } : {}) }
          : {}),
      })
      .where(eq(fixtures.id, fixtureId));

    const source: EventSource = ctx.source === "replay" ? "replay" : "live";
    const out: EventEnvelope<unknown>[] = [];
    const emit = async <T>(type: string, payload: T, targets: { stream?: string; channel?: string }[]) => {
      const seq = await bumpFixtureSeq(tx, fixtureId);
      const env = makeEnvelope({ type, source, entityId: fixtureId, seq, payload, occurredAt: now });
      await enqueueOutbox(tx, env, targets);
      out.push(env);
      return env;
    };

    // 1) fixture.updated (ev:fixture + rt:fixture:{id}) and fixture.summary (rt:live) — same seq
    const seq = await bumpFixtureSeq(tx, fixtureId);
    const summary = (await summaryById(tx, fixtureId))!;
    const mapped = await this.mapEvents(tx, newEvents);
    const updated = makeEnvelope<FixtureUpdatedPayload>({
      type: EVENT_TYPES.fixtureUpdated, source, entityId: fixtureId, seq, occurredAt: now,
      payload: { fixture: summary, changes, newEvents: mapped, statsChanged, lineupsChanged },
    });
    await enqueueOutbox(tx, updated, [{ stream: STREAMS.fixture }, { channel: CHANNELS.fixture(fixtureId) }]);
    const live = makeEnvelope({ type: EVENT_TYPES.fixtureSummary, source, entityId: fixtureId, seq, occurredAt: now, payload: summary });
    await enqueueOutbox(tx, live, [{ channel: CHANNELS.live }]);
    out.push(updated, live);

    // 2) goals (§8.2 step 3)
    const goalTargets = [{ stream: STREAMS.goal }, { channel: CHANNELS.fixture(fixtureId) }, { channel: CHANNELS.live }];
    const allGoals = await tx
      .select()
      .from(fixtureEvents)
      .where(and(eq(fixtureEvents.fixtureId, fixtureId), eq(fixtureEvents.type, "goal")))
      .orderBy(asc(fixtureEvents.minute), asc(sql`coalesce(${fixtureEvents.extra}, 0)`), asc(fixtureEvents.id));
    const byTeam = (teamId: string) => allGoals.filter((g) => g.teamId === teamId);
    const base = {
      fixtureId, leagueId, homeTeamId, awayTeamId, homeShort: summary.home.shortName, awayShort: summary.away.shortName,
    };
    const goalPayload = (g: (typeof allGoals)[number] | undefined, teamId: string, h: number, a: number): GoalPayload => ({
      ...base, teamId, homeGoals: h, awayGoals: a, minute: g ? g.minute : pf.elapsed, scorer: g?.playerName ?? null, assist: g?.assistName ?? null,
    });
    if (!created) {
      const ph = prevGoals[0] ?? 0;
      const pa = prevGoals[1] ?? 0;
      const nh = pf.homeGoals ?? 0;
      const na = pf.awayGoals ?? 0;
      for (let n = ph + 1; n <= nh; n++) await emit(EVENT_TYPES.goalScored, goalPayload(byTeam(homeTeamId)[n - 1], homeTeamId, n, pa), goalTargets);
      for (let n = pa + 1; n <= na; n++) await emit(EVENT_TYPES.goalScored, goalPayload(byTeam(awayTeamId)[n - 1], awayTeamId, nh, n), goalTargets);
      // late enrichment: a goal event arriving for a goal already announced without scorer
      for (const g of newEvents.filter((e) => e.type === "goal")) {
        const ord = byTeam(g.teamId).findIndex((x) => x.id === g.id) + 1;
        const prevTeamGoals = g.teamId === homeTeamId ? ph : pa;
        if (ord > 0 && ord <= prevTeamGoals) {
          const idx = allGoals.findIndex((x) => x.id === g.id);
          const upto = allGoals.slice(0, idx + 1);
          const h = upto.filter((x) => x.teamId === homeTeamId).length;
          const a = upto.filter((x) => x.teamId === awayTeamId).length;
          await emit(EVENT_TYPES.goalEnriched, goalPayload(g, g.teamId, h, a), goalTargets);
        }
      }
    }
    return out;
  }

  private async mapEvents(tx: DbOrTx, rows: (typeof fixtureEvents.$inferSelect)[]): Promise<FixtureEvent[]> {
    void tx;
    return rows
      .sort((a, b) => a.minute - b.minute || (a.extra ?? 0) - (b.extra ?? 0))
      .map((e) => ({
        id: e.id, minute: e.minute, extra: e.extra, teamId: e.teamId, type: e.type, detail: e.detail, comments: e.comments,
        player: e.playerId ? { id: e.playerId, name: e.playerName ?? "?" } : null,
        assist: e.assistPlayerId ? { id: e.assistPlayerId, name: e.assistName ?? "?" } : null,
      }));
  }

  private async geoFor(tx: DbOrTx, fixtureId: string, venueGeom: Point | null, homeTeamId: string, countryName: string | null) {
    let city: Point | null = null;
    if (!venueGeom) {
      const [t] = await tx.select({ geom: venues.geom }).from(teams).innerJoin(venues, eq(venues.id, teams.venueId)).where(eq(teams.id, homeTeamId)).limit(1);
      city = t?.geom ?? null;
    }
    let centroid: Point | null = null;
    if (!venueGeom && !city) {
      const [t] = await tx.select({ countryId: teams.countryId }).from(teams).where(eq(teams.id, homeTeamId)).limit(1);
      const c = await this.resolver.country(tx, countryName);
      centroid = t?.countryId && c && t.countryId === c.id ? c.centroid : (c?.centroid ?? null);
    }
    return resolveGeo(fixtureId, venueGeom, city, centroid);
  }
}

/** Key-order independent JSON (Postgres jsonb reorders object keys). */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

export function samplePayload(minute: number | null, stats: ProviderStat[], homeId: string, awayId: string) {
  const side = (id: string) => Object.fromEntries(stats.filter((s) => s.teamId === id && s.valueNum !== null).map((s) => [s.key, s.valueNum!]));
  return { minute, home: side(homeId), away: side(awayId) };
}
