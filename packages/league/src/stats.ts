// Every statistic is COMPUTED from goals / lineups / ratings. Nothing here is hard-coded.
import { formationSlots } from "./formations.ts";
import { computeFinalRating, type FinalRating } from "./rating.ts";
import type { Goal, LeagueData, Match, Player, Position, Team } from "./types.ts";

export type ScorerRow = { player: Player; team: Team; goals: number; penalties: number; assists: number; matches: number };
export type StandingRow = { team: Team; played: number; won: number; drawn: number; lost: number; goalsFor: number; goalsAgainst: number; goalDiff: number; points: number; form: ("W" | "D" | "L")[] };

const byId = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));

export function finishedMatches(d: LeagueData): Match[] {
  return d.matches.filter((m) => m.status === "finished").sort((a, b) => a.date.localeCompare(b.date));
}

/** Players who appeared in a match (starters + subs that came on). */
export function appearances(d: LeagueData, matchId: string): Set<string> {
  const s = new Set<string>();
  for (const l of d.lineups.filter((x) => x.matchId === matchId)) {
    l.starters.forEach((p) => s.add(p.playerId));
    l.subs.forEach((p) => s.add(p.playerId));
  }
  return s;
}

function playerRows(d: LeagueData): Map<string, ScorerRow> {
  const players = byId(d.players);
  const teams = byId(d.teams);
  const rows = new Map<string, ScorerRow>();
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) {
      const p = players.get(id)!;
      r = { player: p, team: teams.get(p.teamId)!, goals: 0, penalties: 0, assists: 0, matches: 0 };
      rows.set(id, r);
    }
    return r;
  };
  for (const m of finishedMatches(d)) for (const id of appearances(d, m.id)) row(id).matches++;
  for (const g of d.goals) {
    if (g.type !== "own_goal") {
      const r = row(g.scorerId);
      r.goals++;
      if (g.type === "penalty") r.penalties++;
    }
    if (g.assisterId) row(g.assisterId).assists++;
  }
  return rows;
}

/** Most games played (appearances in finished matches): matches desc, then name. */
export function mostAppearances(d: LeagueData, limit?: number): ScorerRow[] {
  const out = [...playerRows(d).values()].filter((r) => r.matches > 0).sort((a, b) => b.matches - a.matches || b.goals - a.goals || a.player.name.localeCompare(b.player.name));
  return limit ? out.slice(0, limit) : out;
}

/**
 * The league cut down to the finished matches kicked off in [from, to) — with their goals, line-ups and ratings —
 * so every stat above can be computed for a period ("this month"). Upcoming matches are dropped.
 */
export function leagueBetween(d: LeagueData, from: Date, to: Date): LeagueData {
  const ids = new Set(
    d.matches.filter((m) => m.status === "finished" && Date.parse(m.date) >= from.getTime() && Date.parse(m.date) < to.getTime()).map((m) => m.id),
  );
  return {
    ...d,
    matches: d.matches.filter((m) => ids.has(m.id)),
    goals: d.goals.filter((g) => ids.has(g.matchId)),
    lineups: d.lineups.filter((l) => ids.has(l.matchId)),
    ratings: d.ratings.filter((r) => ids.has(r.matchId)),
  };
}

/**
 * The "this month" window: the `days` up to `now`. When nothing was played in it (a quiet month, or a season that
 * already ended), the `days` up to the latest finished match instead. Null when no match was ever played.
 */
export function recentWindow(d: LeagueData, now = new Date(), days = 30): { from: Date; to: Date } | null {
  const last = finishedMatches(d).filter((m) => Date.parse(m.date) <= now.getTime()).at(-1);
  if (!last) return null;
  const span = days * 86_400_000;
  const end = Date.parse(last.date) >= now.getTime() - span ? now.getTime() + 1 : Date.parse(last.date) + 1;
  return { from: new Date(end - span), to: new Date(end) };
}

/** Top scorers: goals desc, then fewer penalties, fewer matches, name. Own goals don't count. */
export function topScorers(d: LeagueData, limit?: number): ScorerRow[] {
  const out = [...playerRows(d).values()]
    .filter((r) => r.goals > 0)
    .sort((a, b) => b.goals - a.goals || a.penalties - b.penalties || a.matches - b.matches || a.player.name.localeCompare(b.player.name));
  return limit ? out.slice(0, limit) : out;
}

export function topAssists(d: LeagueData, limit?: number): ScorerRow[] {
  const out = [...playerRows(d).values()]
    .filter((r) => r.assists > 0)
    .sort((a, b) => b.assists - a.assists || a.matches - b.matches || a.player.name.localeCompare(b.player.name));
  return limit ? out.slice(0, limit) : out;
}

/** Standings: 3/1/0 points; tie-break goal difference, goals for, name. */
export function standings(d: LeagueData): StandingRow[] {
  const rows = new Map(d.teams.map((t) => [t.id, { team: t, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDiff: 0, points: 0, form: [] as ("W" | "D" | "L")[] }]));
  for (const m of finishedMatches(d)) {
    const h = rows.get(m.homeTeamId)!;
    const a = rows.get(m.awayTeamId)!;
    const hs = m.homeScore ?? 0;
    const as = m.awayScore ?? 0;
    h.played++; a.played++;
    h.goalsFor += hs; h.goalsAgainst += as; a.goalsFor += as; a.goalsAgainst += hs;
    if (hs > as) { h.won++; a.lost++; h.points += 3; h.form.push("W"); a.form.push("L"); }
    else if (hs < as) { a.won++; h.lost++; a.points += 3; a.form.push("W"); h.form.push("L"); }
    else { h.drawn++; a.drawn++; h.points++; a.points++; h.form.push("D"); a.form.push("D"); }
  }
  return [...rows.values()]
    .map((r) => ({ ...r, goalDiff: r.goalsFor - r.goalsAgainst, form: r.form.slice(-5) }))
    .sort((x, y) => y.points - x.points || y.goalDiff - x.goalDiff || y.goalsFor - x.goalsFor || x.team.name.localeCompare(y.team.name));
}

/** Final rating of one player in one match (see rating.ts). */
export function matchRating(d: LeagueData, matchId: string, playerId: string): FinalRating | null {
  return computeFinalRating(d.ratings.filter((r) => r.matchId === matchId && r.playerId === playerId));
}

/** Average final rating per player over finished matches they played. */
export function averageRatings(d: LeagueData): { player: Player; team: Team; average: number; matches: number }[] {
  const teams = byId(d.teams);
  const sums = new Map<string, { sum: number; n: number }>();
  for (const m of finishedMatches(d))
    for (const pid of appearances(d, m.id)) {
      const r = matchRating(d, m.id, pid);
      if (!r) continue;
      const s = sums.get(pid) ?? { sum: 0, n: 0 };
      s.sum += r.value; s.n++;
      sums.set(pid, s);
    }
  return d.players
    .filter((p) => sums.has(p.id))
    .map((p) => ({ player: p, team: teams.get(p.teamId)!, average: Math.round((sums.get(p.id)!.sum / sums.get(p.id)!.n) * 10) / 10, matches: sums.get(p.id)!.n }))
    .sort((a, b) => b.average - a.average || b.matches - a.matches || a.player.name.localeCompare(b.player.name));
}

export function latestFinishedRound(d: LeagueData): number | null {
  const rounds = finishedMatches(d).map((m) => m.round);
  return rounds.length ? Math.max(...rounds) : null;
}

export type TeamOfRoundSlot = { x: number; y: number; position: Position; player: Player; team: Team; rating: number };

/**
 * Team of the Round: the best-rated GK + the best outfield players placed in `formation` (default 3-2-1).
 * Each line prefers players of that position; empty spots are filled with the best remaining outfield players.
 */
export function teamOfTheRound(d: LeagueData, round = latestFinishedRound(d), formation = d.league.sideSize === 6 ? "2-2-1" : "3-2-1"): TeamOfRoundSlot[] {
  if (round == null) return [];
  const players = byId(d.players);
  const teams = byId(d.teams);
  const rated: { player: Player; rating: number }[] = [];
  for (const m of finishedMatches(d).filter((x) => x.round === round))
    for (const pid of appearances(d, m.id)) {
      const r = matchRating(d, m.id, pid);
      if (r) rated.push({ player: players.get(pid)!, rating: r.value });
    }
  rated.sort((a, b) => b.rating - a.rating || a.player.name.localeCompare(b.player.name));
  const used = new Set<string>();
  const take = (pos: Position | null) => {
    const c = rated.find((x) => !used.has(x.player.id) && (pos === null ? x.player.position !== "GK" : x.player.position === pos));
    if (c) used.add(c.player.id);
    return c;
  };
  return formationSlots(formation)
    .map((slot) => ({ slot, pick: take(slot.position) ?? (slot.position === "GK" ? undefined : take(null)) }))
    .filter((x) => x.pick)
    .map(({ slot, pick }) => ({ ...slot, player: pick!.player, team: teams.get(pick!.player.teamId)!, rating: pick!.rating }));
}

/** Per-match flags for the lineup pitch: goals scored, subbed off (minute), captain. */
export function playerMatchFlags(d: LeagueData, matchId: string, playerId: string) {
  const goals = d.goals.filter((g) => g.matchId === matchId && g.scorerId === playerId && g.type !== "own_goal").length;
  const subbedOff = d.lineups.find((l) => l.matchId === matchId && l.subs.some((s) => s.replacedPlayerId === playerId))?.subs.find((s) => s.replacedPlayerId === playerId)?.minuteIn ?? null;
  const p = d.players.find((x) => x.id === playerId);
  const captain = !!p && d.teams.find((t) => t.id === p.teamId)?.captainId === playerId;
  return { goals, subbedOff, captain };
}

/** Running score after each goal, plus the half-time score. */
export function matchTimeline(d: LeagueData, matchId: string) {
  const m = d.matches.find((x) => x.id === matchId)!;
  const goals = d.goals.filter((g) => g.matchId === matchId).sort((a, b) => a.minute - b.minute);
  let h = 0;
  let a = 0;
  const events = goals.map((g: Goal) => {
    if (g.teamId === m.homeTeamId) h++;
    else a++;
    return { goal: g, side: g.teamId === m.homeTeamId ? ("home" as const) : ("away" as const), score: [h, a] as [number, number] };
  });
  const half = d.league.halfMinutes;
  const ht = events.filter((e) => e.goal.minute <= half).at(-1)?.score ?? [0, 0];
  return { events, halfTime: ht as [number, number], fullTime: [m.homeScore ?? h, m.awayScore ?? a] as [number, number], halfMinute: half };
}
