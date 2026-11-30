/**
 * Shared read-model builders (FixtureSummary / FixtureDetail / PulseSeries from Postgres).
 * Used by the api (`/fixtures*`), the realtime gateway (snapshots) and the ingest worker (event payloads),
 * so every surface renders the exact same shape (contracts/live.ts).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import {
  FINISHED_STATUSES, LIVE_STATUSES, type CompetitionItem, type FixtureDetail, type FixtureEvent, type FixtureStat, type FixtureStatus, type FixtureSummary,
  type H2HGame, type Lineup, type PulseSeries,
} from "@pw/contracts";
import {
  countries, follows, fixtureEvents, fixtureLineups, fixtureStatSamples, fixtureStats, fixtures, leagues, players, replayRuns, simSources, teams, venues,
  type DbOrTx,
} from "@pw/db";
import type { TrackedCompetition } from "./open/competitions.ts";
import { storage } from "@pw/runtime";

export type ReadOpts = { useRealCrests?: boolean };

type FixtureRow = typeof fixtures.$inferSelect;

/** Cached MinIO copy first (`logos/{provider}/{id}.png`), else the provider URL (download pending or failed). */
const logoUrl = (key: string | null, opts: ReadOpts, fallback: string | null = null) =>
  opts.useRealCrests === false ? null : key ? storage.publicUrl(key) : fallback;

const STATUS_LONG: Record<FixtureStatus, string> = {
  NS: "Scheduled", "1H": "First Half", HT: "Halftime", "2H": "Second Half", ET: "Extra Time", BT: "Break", P: "Penalties", FT: "Full Time",
  AET: "After Extra Time", PEN: "Final (Penalties)", SUSP: "Suspended", INT: "Interrupted", PST: "Postponed", CANC: "Cancelled", ABD: "Abandoned",
  AWD: "Awarded", WO: "Walkover", LIVE: "In Progress",
};

/** Fallback clock label for rows without a provider label (API-Football / replay). */
export function defaultMinuteLabel(status: FixtureStatus, elapsed: number | null): string | null {
  if (["HT", "FT", "AET", "PEN", "PST", "CANC", "ABD"].includes(status)) return status;
  if (LIVE_STATUSES.includes(status)) return elapsed !== null ? `${elapsed}'` : "LIVE";
  return null;
}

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
    return { id, name: t?.name ?? "?", shortName: t?.shortName ?? "?", logoUrl: logoUrl(t?.logoKey ?? null, opts, t?.logoUrl ?? null), primaryColor: t?.primaryColor ?? null };
  };
  return rows.map((r) => {
    const l = lm.get(r.leagueId);
    const v = r.venueId ? vm.get(r.venueId) : undefined;
    const e = em.get(r.id);
    const leagueLogo = logoUrl(l?.l.logoKey ?? null, opts, l?.l.logoUrl ?? null);
    return {
      id: r.id,
      source: r.source,
      replayRunId: r.replayRunId,
      league: {
        id: r.leagueId,
        name: l?.l.name ?? "?",
        shortName: l?.l.shortName ?? null,
        countryIso2: l?.iso2?.trim() ?? null,
        logoUrl: leagueLogo,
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
      competition: {
        id: r.leagueId,
        key: l?.l.competitionKey ?? null,
        name: l?.l.name ?? "?",
        shortName: l?.l.shortName ?? null,
        country: l?.l.countryName ?? null,
        countryIso2: l?.iso2?.trim() ?? null,
        logoUrl: leagueLogo,
        priority: l?.l.priority ?? null,
        kind: l?.l.kind ?? "league",
      },
      minuteLabel: r.minuteLabel ?? defaultMinuteLabel(r.status, r.elapsed),
      statusLong: r.statusLong ?? STATUS_LONG[r.status] ?? r.status,
      provider: r.provider ?? (r.source === "replay" ? "statsbomb" : r.afFixtureId !== null ? (r.afFixtureId < 0 ? "footballdata" : "apifootball") : null),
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

/** Real (non-replay) live surface: live-status rows that kicked off < 4 h ago + live rows finished in the last 30 min. */
export function liveRealWhere(now = new Date()): SQL {
  const grace = new Date(now.getTime() - LIVE_GRACE_MIN * 60_000);
  return or(
    // a provider that never sends the final whistle must not keep a match "live" forever (TheSportsDB free data lags)
    and(eq(fixtures.source, "live"), inArray(fixtures.status, LIVE_STATUSES), gte(fixtures.kickoffUtc, new Date(now.getTime() - LIVE_MAX_AGE_H * 3600e3))),
    // "finished in the last 30 min": updated recently AND kicked off recently enough (re-ingesting old results — e.g. a
    // final summary or an ingest restart — bumps updated_at without the match having just ended)
    and(
      eq(fixtures.source, "live"),
      inArray(fixtures.status, FINISHED_STATUSES),
      gte(fixtures.updatedAt, grace),
      gte(fixtures.kickoffUtc, new Date(now.getTime() - (FINISHED_KICKOFF_WINDOW_MIN + LIVE_GRACE_MIN) * 60_000)),
    ),
  )!;
}

/** A match finished "just now" kicked off at most this long ago (90 min + half-time + stoppage + extra time + penalties). */
export const FINISHED_KICKOFF_WINDOW_MIN = 165;

export const LIVE_MAX_AGE_H = 4;

/** Fixtures of running replay runs (or runs that finished in the last 30 min). */
export function liveReplayWhere(now = new Date()): SQL {
  const grace = new Date(now.getTime() - LIVE_GRACE_MIN * 60_000);
  return inArray(
    fixtures.replayRunId,
    sql`(select ${replayRuns.id} from ${replayRuns} where ${replayRuns.status} = 'running' or (${replayRuns.status} = 'finished' and ${replayRuns.stoppedAt} >= ${grace.toISOString()}))`,
  );
}

export type ReplayMode = "include" | "exclude" | "only";

/**
 * Live surface. `replay`: "include" (v1 behaviour, kept for the WS `live` room snapshot — rows stay tagged source="replay"),
 * "exclude" (v2 default REST list: real matches only), "only" (Dev Panel replay view).
 */
export function liveWhere(now = new Date(), replay: ReplayMode = "include"): SQL {
  if (replay === "only") return liveReplayWhere(now);
  if (replay === "exclude") return liveRealWhere(now);
  return or(liveRealWhere(now), liveReplayWhere(now))!;
}

export const liveSummaries = (db: DbOrTx, opts: ReadOpts & { replay?: ReplayMode; leagueIds?: string[] } = {}, now = new Date()) =>
  summariesWhere(db, and(liveWhere(now, opts.replay ?? "include"), opts.leagueIds?.length ? inArray(fixtures.leagueId, opts.leagueIds) : undefined), opts);

/** UTC offset (ms) of an IANA zone at an instant; throws RangeError for unknown zones. */
export function tzOffsetMs(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - Math.floor(at.getTime() / 1000) * 1000;
}

/** [from, to) instants of a calendar date in a time zone (DST-safe). */
export function zonedDayRange(date: string, tz = "UTC"): { from: Date; to: Date } {
  const midnight = (d: string) => {
    const guess = new Date(`${d}T00:00:00Z`);
    const first = guess.getTime() - tzOffsetMs(tz, guess);
    return new Date(guess.getTime() - tzOffsetMs(tz, new Date(first)));
  };
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86400e3).toISOString().slice(0, 10);
  return { from: midnight(date), to: midnight(next) };
}

/** Today's calendar date in a time zone. */
export function zonedToday(tz = "UTC", now = new Date()): string {
  return new Date(now.getTime() + tzOffsetMs(tz, now)).toISOString().slice(0, 10);
}

export type FixturesByDateOpts = ReadOpts & {
  date: string;
  tz?: string;
  leagueIds?: string[];
  /** only fixtures followed by this user (team / league / fixture follows) */
  followedBy?: string | null;
  /** v2: replay rows only when explicitly requested (then ONLY replay rows) */
  replay?: boolean;
};

/** Fixtures whose home/away team, league or the fixture itself is followed by a user. */
export function followedWhere(userId: string): SQL {
  const f = (type: "team" | "league" | "fixture") =>
    sql`(select ${follows.entityId} from ${follows} where ${follows.userId} = ${userId} and ${follows.entityType} = ${type})`;
  return or(inArray(fixtures.homeTeamId, f("team")), inArray(fixtures.awayTeamId, f("team")), inArray(fixtures.leagueId, f("league")), inArray(fixtures.id, f("fixture")))!;
}

/** `/fixtures?date=` — every fixture kicking off on a calendar date (in `tz`, default UTC), sorted by kick-off. */
export function fixturesByDate(db: DbOrTx, o: FixturesByDateOpts) {
  const { from, to } = zonedDayRange(o.date, o.tz ?? "UTC");
  return summariesWhere(
    db,
    and(
      o.replay ? eq(fixtures.source, "replay") : inArray(fixtures.source, ["live", "historic"]),
      gte(fixtures.kickoffUtc, from),
      lt(fixtures.kickoffUtc, to),
      o.leagueIds?.length ? inArray(fixtures.leagueId, o.leagueIds) : undefined,
      o.followedBy ? followedWhere(o.followedBy) : undefined,
    ),
    o,
    2000,
  );
}

/** Resolves competition filters (uuid or tracked key, comma-separated) to league ids. Unknown keys resolve to nothing. */
export async function resolveCompetitionIds(db: DbOrTx, raw: string): Promise<string[]> {
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  const uuids = parts.filter((p) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p));
  const keys = parts.filter((p) => !uuids.includes(p));
  const rows = keys.length ? await db.select({ id: leagues.id }).from(leagues).where(inArray(leagues.competitionKey, keys)) : [];
  return [...uuids, ...rows.map((r) => r.id)];
}

/** GET /competitions — the tracked list (sorted by priority) with DB ids/logos once ingested and today's counts. */
export async function competitionList(db: DbOrTx, tracked: TrackedCompetition[], opts: ReadOpts & { tz?: string; now?: Date } = {}): Promise<CompetitionItem[]> {
  const now = opts.now ?? new Date();
  const tz = opts.tz ?? "UTC";
  const rows = tracked.length
    ? await db
        .select({ l: leagues, iso2: countries.iso2 })
        .from(leagues)
        .leftJoin(countries, eq(countries.id, leagues.countryId))
        .where(inArray(leagues.competitionKey, tracked.map((t) => t.key)))
    : [];
  const byKey = new Map(rows.map((r) => [r.l.competitionKey!, r]));
  const { from, to } = zonedDayRange(zonedToday(tz, now), tz);
  const ids = rows.map((r) => r.l.id);
  const liveFrom = new Date(now.getTime() - LIVE_MAX_AGE_H * 3600e3);
  const counts = ids.length
    ? await db
        .select({
          leagueId: fixtures.leagueId,
          today: sql<number>`(count(*) filter (where ${fixtures.kickoffUtc} >= ${from.toISOString()} and ${fixtures.kickoffUtc} < ${to.toISOString()}))::int`,
          live: sql<number>`(count(*) filter (where ${inArray(fixtures.status, LIVE_STATUSES)} and ${fixtures.kickoffUtc} >= ${liveFrom.toISOString()}))::int`,
        })
        .from(fixtures)
        .where(and(inArray(fixtures.leagueId, ids), eq(fixtures.source, "live"), isNull(fixtures.replayRunId)))
        .groupBy(fixtures.leagueId)
    : [];
  const cm = new Map(counts.map((c) => [c.leagueId, c]));
  return [...tracked]
    .sort((a, b) => a.priority - b.priority)
    .map((t) => {
      const r = byKey.get(t.key);
      const c = r ? cm.get(r.l.id) : undefined;
      return {
        id: r?.l.id ?? null,
        key: t.key,
        provider: t.provider,
        name: r?.l.name ?? t.name,
        shortName: r?.l.shortName ?? null,
        country: t.country,
        countryIso2: r?.iso2?.trim() ?? null,
        logoUrl: r ? logoUrl(r.l.logoKey, opts, r.l.logoUrl) : null,
        priority: t.priority,
        kind: t.kind,
        fixturesToday: c?.today ?? 0,
        liveNow: c?.live ?? 0,
      };
    });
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
    h2h: Array.isArray(row.h2h) ? (row.h2h as H2HGame[]) : null,
  };
}
