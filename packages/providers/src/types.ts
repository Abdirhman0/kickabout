import type { BudgetPool, FixtureStatus } from "@pw/contracts";

/** Provider namespace used for entity_xref rows. */
export type XrefProvider = "apifootball" | "footballdata" | "statsbomb";

export type ProviderTeam = {
  id: string;
  name: string;
  code: string | null;
  logo: string | null;
  country?: string | null;
  primaryColor?: string | null;
};

export type ProviderLeague = {
  id: string;
  name: string;
  country: string | null;
  logo: string | null;
  season: number;
  round: string | null;
  /** API-Football league id when known (also for non-AF namespaces, e.g. the StatsBomb bundle). */
  afId: number | null;
};

export type ProviderVenue = {
  id: string | null;
  name: string | null;
  city: string | null;
  lat?: number | null;
  lng?: number | null;
  capacity?: number | null;
};

export type ProviderEvent = {
  minute: number;
  extra: number | null;
  teamId: string;
  playerId: string | null;
  playerName: string | null;
  assistId: string | null;
  assistName: string | null;
  type: "goal" | "card" | "subst" | "var";
  detail: string;
  comments: string | null;
};

export type ProviderLineupPlayer = { id: string | null; name: string; number: number | null; pos: string | null; grid: string | null; starter: boolean };
export type ProviderLineup = { teamId: string; formation: string | null; coachId: string | null; coachName: string | null; players: ProviderLineupPlayer[] };
export type ProviderStat = { teamId: string; key: string; valueNum: number | null; valueText: string | null };

export type ProviderFixtureSummary = {
  provider: XrefProvider;
  id: string;
  kickoffUtc: string;
  status: FixtureStatus;
  elapsed: number | null;
  league: ProviderLeague;
  home: ProviderTeam;
  away: ProviderTeam;
  homeGoals: number | null;
  awayGoals: number | null;
  venue: ProviderVenue | null;
};

export type ProviderFixtureDetail = ProviderFixtureSummary & {
  details: { events: ProviderEvent[]; lineups: ProviderLineup[]; stats: ProviderStat[] };
};

export type ProviderFixture = ProviderFixtureSummary & { details?: ProviderFixtureDetail["details"] };

/** Context of one budgeted call: which pool pays, and (optionally) the showcase window drawing from its reserve. */
export type CallCtx = { pool: BudgetPool; showcaseWindowId?: string | null };

/** §8.1 — every provider adapter implements this; all HTTP goes through BudgetedClient. */
export interface LiveProvider {
  name: "apifootball" | "footballdata";
  /** 1 call: scores/status/elapsed of all live fixtures. */
  fetchLive(ctx?: CallCtx): Promise<ProviderFixtureSummary[]>;
  /** 1 call (≤ 20 ids): events, lineups, statistics. */
  fetchDetails(ids: string[], ctx?: CallCtx): Promise<ProviderFixtureDetail[]>;
  /** 1 call: fixtures of a UTC date. */
  fetchByDate(dateISO: string, ctx?: CallCtx): Promise<ProviderFixtureSummary[]>;
  /** 1 call: teams of a league season. */
  fetchLeagueTeams(leagueId: string, season: number, ctx?: CallCtx): Promise<ProviderTeam[]>;
}

/** Normalises a provider statistic label to our key ("Shots on Goal" → "shots_on_goal", "Passes %" → "passes_pct"). */
export function statKey(label: string): string {
  return label
    .trim()
    .replace(/%/g, "pct")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/** "55%" → 55, "1.82" → 1.82, 7 → 7, null → null. */
export function statValue(v: unknown): { valueNum: number | null; valueText: string | null } {
  if (v === null || v === undefined) return { valueNum: null, valueText: null };
  if (typeof v === "number") return { valueNum: v, valueText: null };
  const s = String(v);
  const n = Number.parseFloat(s.replace("%", ""));
  return { valueNum: Number.isFinite(n) ? n : null, valueText: s };
}
