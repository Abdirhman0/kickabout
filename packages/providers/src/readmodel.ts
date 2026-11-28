/**
 * Shared read-model builders (FixtureSummary / FixtureDetail / PulseSeries from Postgres).
 * Used by the api (`/fixtures*`), the realtime gateway (snapshots) and the ingest worker (event payloads),
 * so every surface renders the exact same shape (contracts/live.ts).
 */
import { and, asc, desc, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import {
  FINISHED_STATUSES, LIVE_STATUSES, type FixtureDetail, type FixtureEvent, type FixtureStat, type FixtureSummary, type Lineup, type PulseSeries,
} from "@pw/contracts";
import {
  countries, fixtureEvents, fixtureLineups, fixtureStatSamples, fixtureStats, fixtures, leagues, players, replayRuns, simSources, teams, venues,
  type DbOrTx,
} from "@pw/db";
import { storage } from "@pw/runtime";

export type ReadOpts = { useRealCrests?: boolean };

type FixtureRow = typeof fixtures.$inferSelect;

const logoUrl = (key: string | null, opts: ReadOpts) => (key && opts.useRealCrests !== false ? storage.publicUrl(key) : null);

function eventLabel(e: { minute: number; extra: number | null; type: string; detail: string; playerName: string | null }): string {
  const tag = e.type === "goal" ? "GOAL" : e.type === "card" ? (e.detail.startsWith("Red") ? "RC" : "YC") : e.type === "subst" ? "SUB" : "VAR";
  const min = e.extra ? `${e.minute}+${e.extra}'` : `${e.minute}'`;
  return `${min} ${tag}${e.playerName ? ` ${e.playerName}` : ""}`;
}

/** Builds FixtureSummary objects for the given fixture rows (batched lookups). */
export async function summariesForRows(db: DbOrTx, rows: FixtureRow[], opts: ReadOpts = {}): Promise<FixtureSummary[]> {
  if (!rows.length) return [];
  const teamIds = [...new Set(rows.flatMap((r) => [r.homeTeamId, r.awayTeamId]))];
  const leagueIds = [...new Set(rows.map((r) => r.leagueId))];
  const venueIds = [...new Set(rows.map((r) => r.venueId).filter((v): v is string => !!v))];
  const fixtureIds = rows.map((r) => r.id);
  const [teamRows, leagueRows, venueRows, lastEvents] = await Promise.all([
    db.select().from(teams).where(inArray(teams.id, teamIds)),
    db
      .select({ l: leagues, iso2: countries.iso2 })
      .from(leagues)
      .leftJoin(countries, eq(countries.id, leagues.countryId))
      .where(inArray(leagues.id, leagueIds)),
    venueIds.length ? db.select().from(venues).where(inArray(venues.id, venueIds)) : Promise.resolve([]),
    db
      .selectDistinctOn([fixtureEvents.fixtureId], {
        fixtureId: fixtureEvents.fixtureId, minute: fixtureEvents.minute, extra: fixtureEvents.extra, type: fixtureEvents.type,
        detail: fixtureEvents.detail, playerName: fixtureEvents.playerName,
      })
      .from(fixtureEvents)
      .where(inArray(fixtureEvents.fixtureId, fixtureIds))
      .orderBy(fixtureEvents.fixtureId, desc(fixtureEvents.minute), desc(sql`coalesce(${fixtureEvents.extra}, 0)`), desc(fixtureEvents.type)),
  ]);
  const tm = new Map(teamRows.map((t) => [t.id, t]));
  const lm = new Map(leagueRows.map((l) => [l.l.id, l]));
  const vm = new Map(venueRows.map((v) => [v.id, v]));
  const em = new Map(lastEvents.map((e) => [e.fixtureId, e]));
  const teamRef = (id: string) => {
    const t = tm.get(id);
    return { id, name: t?.name ?? "?", shortName: t?.shortName ?? "?", logoUrl: logoUrl(t?.logoKey ?? null, opts), primaryColor: t?.primaryColor ?? null };
  };
  return rows.map((r) => {
    const l = lm.get(r.leagueId);
    const v = r.venueId ? vm.get(r.venueId) : undefined;
    const e = em.get(r.id);
    return {
      id: r.id,
      source: r.source,
      replayRunId: r.replayRunId,
      league: {
        id: r.leagueId,
        name: l?.l.name ?? "?",
        shortName: l?.l.shortName ?? null,
        countryIso2: l?.iso2?.trim() ?? null,
        logoUrl: logoUrl(l?.l.logoKey ?? null, opts),
        tier: l?.l.tier ?? null,
      },
      kickoffUtc: r.kickoffUtc.toISOString(),
      status: r.status,
      elapsed: r.elapsed,
      home: teamRef(r.homeTeamId),
      away: teamRef(r.awayTeamId),
      homeGoals: r.homeGoals,
      awayGoals: r.awayGoals,
      geo: r.geom ? { lat: r.geom.lat, lng: r.geom.lng, precision: r.geoPrecision ?? "country" } : null,
      venue: v ? { id: v.id, name: v.name, city: v.city, capacity: v.capacity, modelKey: v.modelKey } : null,
      lastEvent: e ? eventLabel(e) : null,
      seq: r.seq,
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

export async function summariesWhere(db: DbOrTx, where: SQL | undefined, opts: ReadOpts = {}, limit = 500): Promise<FixtureSummary[]> {
  const rows = await db.select().from(fixtures).where(where).orderBy(asc(fixtures.kickoffUtc), asc(fixtures.id)).limit(limit);
  return summariesForRows(db, rows, opts);
}

export async function summaryById(db: DbOrTx, id: string, opts: ReadOpts = {}): Promise<FixtureSummary | null> {
  return (await summariesWhere(db, eq(fixtures.id, id), opts, 1))[0] ?? null;
}

/** How long finished fixtures stay on the live surface. */
export const LIVE_GRACE_MIN = 30;

/**
 * `/fixtures/live`: live-status rows, live rows finished in the last 30 min, and all fixtures of running replay runs
 * (or runs that finished in the last 30 min). Replay rows are flagged by `source = "replay"` + `replayRunId`.
 */
export function liveWhere(now = new Date()): SQL {
  const grace = new Date(now.getTime() - LIVE_GRACE_MIN * 60_000);
  return or(
    and(eq(fixtures.source, "live"), inArray(fixtures.status, LIVE_STATUSES)),
    and(eq(fixtures.source, "live"), inArray(fixtures.status, FINISHED_STATUSES), gte(fixtures.updatedAt, grace)),
    inArray(
      fixtures.replayRunId,
      sql`(select ${replayRuns.id} from ${replayRuns} where ${replayRuns.status} = 'running' or (${replayRuns.status} = 'finished' and ${replayRuns.stoppedAt} >= ${grace.toISOString()}))`,
    ),
  )!;
}

export const liveSummaries = (db: DbOrTx, opts: ReadOpts = {}, now = new Date()) => summariesWhere(db, liveWhere(now), opts);

/** `/fixtures?date=&leagueId=` — real (non-replay) fixtures kicking off on a UTC date. */
export function fixturesByDate(db: DbOrTx, date: string, leagueId?: string, opts: ReadOpts = {}) {
  const from = new Date(`${date}T00:00:00Z`);
  const to = new Date(from.getTime() + 86400e3);
  return summariesWhere(
    db,
    and(
      inArray(fixtures.source, ["live", "historic"]),
      gte(fixtures.kickoffUtc, from),
      sql`${fixtures.kickoffUtc} < ${to.toISOString()}`,
      leagueId ? eq(fixtures.leagueId, leagueId) : undefined,
    ),
    opts,
  );
}

// ── Pulse (§11.4) ───────────────────────────────────────────────────────────
export type StatSamplePayload = { minute: number | null; home: Record<string, number>; away: Record<string, number> };

/** momentum_t = 3·ΔshotsOnTarget + 1·ΔshotsOffTarget + 0.5·Δcorners per team; value = home − away (home +, away −). */
export function computeMomentum(samples: StatSamplePayload[]): { minute: number | null; value: number }[] {
  const w = (s: Record<string, number> | undefined, p: Record<string, number> | undefined) => {
    const d = (k: string) => Math.max(0, (s?.[k] ?? 0) - (p?.[k] ?? 0));
    return 3 * d("shots_on_goal") + d("shots_off_goal") + 0.5 * d("corner_kicks");
  };
  return samples.map((s, i) => {
    const prev = i > 0 ? samples[i - 1] : undefined;
    return { minute: s.minute, value: w(s.home, prev?.home) - w(s.away, prev?.away) };
  });
}

export async function fixturePulse(db: DbOrTx, fixtureId: string): Promise<PulseSeries> {
  const rows = await db
    .select()
    .from(fixtureStatSamples)
    .where(eq(fixtureStatSamples.fixtureId, fixtureId))
    .orderBy(asc(fixtureStatSamples.sampledAt), asc(fixtureStatSamples.id));
  const samples = rows.map((r) => {
    const p = r.payload as StatSamplePayload;
    return { sampledAt: r.sampledAt.toISOString(), minute: p.minute ?? null, home: p.home ?? {}, away: p.away ?? {} };
  });
  const last = samples[samples.length - 1];
  const ph = last?.home.ball_possession;
  const pa = last?.away.ball_possession;
  return {
    fixtureId,
    approximate: true,
    samples,
    momentum: computeMomentum(samples),
    possession: ph !== undefined && pa !== undefined ? { home: ph, away: pa } : null,
  };
}

// ── Detail ──────────────────────────────────────────────────────────────────
export async function fixtureDetail(db: DbOrTx, id: string, opts: ReadOpts = {}): Promise<FixtureDetail | null> {
  const [row] = await db.select().from(fixtures).where(eq(fixtures.id, id)).limit(1);
  if (!row) return null;
  const [summary] = await summariesForRows(db, [row], opts);
  const [evRows, statRows, lineupRows, pulse, sim] = await Promise.all([
    db.select().from(fixtureEvents).where(eq(fixtureEvents.fixtureId, id)).orderBy(asc(fixtureEvents.minute), asc(sql`coalesce(${fixtureEvents.extra}, 0)`)),
    db.select().from(fixtureStats).where(eq(fixtureStats.fixtureId, id)),
    db.select().from(fixtureLineups).where(eq(fixtureLineups.fixtureId, id)),
    fixturePulse(db, id),
    db.select({ id: simSources.id }).from(simSources).where(eq(simSources.fixtureId, id)).limit(1),
  ]);
  const playerIds = [...new Set(evRows.flatMap((e) => [e.playerId, e.assistPlayerId]).filter((x): x is string => !!x))];
  const pRows = playerIds.length ? await db.select({ id: players.id, knownAs: players.knownAs }).from(players).where(inArray(players.id, playerIds)) : [];
  const pm = new Map(pRows.map((p) => [p.id, p.knownAs]));
  const ref = (pid: string | null, name: string | null) => (pid ? { id: pid, name: name ?? pm.get(pid) ?? "?" } : null);
  const events: FixtureEvent[] = evRows.map((e) => ({
    id: e.id, minute: e.minute, extra: e.extra, teamId: e.teamId, type: e.type, detail: e.detail, comments: e.comments,
    player: ref(e.playerId, e.playerName), assist: ref(e.assistPlayerId, e.assistName),
  }));
  const stats: FixtureStat[] = statRows.map((s) => ({ teamId: s.teamId, key: s.key, valueNum: s.valueNum, valueText: s.valueText }));
  const order = [row.homeTeamId, row.awayTeamId];
  const lineups: Lineup[] = lineupRows
    .sort((a, b) => order.indexOf(a.teamId) - order.indexOf(b.teamId))
    .map((l) => ({
      teamId: l.teamId,
      formation: l.formation,
      coach: l.coachName ? { id: l.coachId, name: l.coachName } : null,
      players: l.players as Lineup["players"],
    }));
  return {
    ...summary!,
    round: row.round,
    season: row.season,
    events,
    stats,
    lineups,
    pulse: pulse.samples.length ? pulse : null,
    simSourceId: sim[0]?.id ?? null,
  };
}
