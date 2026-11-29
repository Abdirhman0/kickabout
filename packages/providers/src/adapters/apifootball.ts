import type { FixtureStatus } from "@pw/contracts";
import { FixtureStatus as FixtureStatusSchema } from "@pw/contracts";
import type { BudgetedClient } from "../budget/client.ts";
import {
  statKey, statValue, type CallCtx, type LiveProvider, type ProviderEvent, type ProviderFixture, type ProviderFixtureDetail,
  type ProviderFixtureSummary, type ProviderLineup, type ProviderStat, type ProviderTeam, type XrefProvider,
} from "../types.ts";

// ── API-Football v3 response shapes (only the fields we read) ───────────────
type Id = number | string | null;
export type AfTeam = { id: Id; name: string; code?: string | null; logo?: string | null; country?: string | null };
export type AfFixtureItem = {
  fixture: {
    id: number | string;
    date: string;
    venue?: { id: Id; name: string | null; city: string | null } | null;
    status: { short: string; elapsed: number | null; extra?: number | null };
  };
  league: { id: number | string; name: string; country: string | null; logo?: string | null; season: number; round?: string | null; af_id?: number };
  teams: { home: AfTeam; away: AfTeam };
  goals: { home: number | null; away: number | null };
  events?: {
    time: { elapsed: number | null; extra: number | null };
    team: { id: Id };
    player: { id: Id; name: string | null };
    assist: { id: Id; name: string | null };
    type: string;
    detail: string;
    comments: string | null;
  }[];
  lineups?: {
    team: { id: Id; colors?: { player?: { primary?: string } } | null };
    coach?: { id: Id; name: string | null } | null;
    formation: string | null;
    startXI: { player: { id: Id; name: string; number: number | null; pos: string | null; grid: string | null } }[];
    substitutes: { player: { id: Id; name: string; number: number | null; pos: string | null; grid: string | null } }[];
  }[];
  statistics?: { team: { id: Id }; statistics: { type: string; value: unknown }[] }[];
};
export type AfEnvelope<T> = { get?: string; parameters?: unknown; errors?: unknown; results?: number; response: T[] };

const sid = (v: Id): string | null => (v === null || v === undefined || v === "" ? null : String(v));

export function mapAfStatus(short: string): FixtureStatus {
  if (short === "TBD") return "NS";
  const r = FixtureStatusSchema.safeParse(short);
  return r.success ? r.data : "NS";
}

function mapEventType(type: string, detail: string): ProviderEvent["type"] | null {
  const t = type.toLowerCase();
  if (t === "goal") return detail === "Missed Penalty" ? null : "goal";
  if (t === "card") return "card";
  if (t === "subst") return "subst";
  if (t === "var") return "var";
  return null;
}

const team = (t: AfTeam, colors?: string | null): ProviderTeam => ({
  id: String(t.id),
  name: t.name,
  code: t.code ?? null,
  logo: t.logo ?? null,
  country: t.country ?? null,
  primaryColor: colors ? `#${colors.replace(/^#/, "").slice(0, 6).toUpperCase()}` : null,
});

/** Parses one API-Football fixture item. `provider` lets the StatsBomb bundle reuse the same shape in its own id namespace. */
export function parseAfFixture(item: AfFixtureItem, provider: XrefProvider = "apifootball"): ProviderFixture {
  const leagueAfId = provider === "apifootball" ? Number(item.league.id) : (item.league.af_id ?? Number(item.league.id));
  const colorOf = (teamId: Id) => item.lineups?.find((l) => String(l.team.id) === String(teamId))?.team.colors?.player?.primary ?? null;
  const summary: ProviderFixtureSummary = {
    provider,
    id: String(item.fixture.id),
    kickoffUtc: new Date(item.fixture.date).toISOString(),
    status: mapAfStatus(item.fixture.status.short),
    elapsed: item.fixture.status.elapsed ?? null,
    league: {
      id: String(item.league.id),
      name: item.league.name,
      country: item.league.country ?? null,
      logo: item.league.logo ?? null,
      season: item.league.season,
      round: item.league.round ?? null,
      afId: Number.isFinite(leagueAfId) ? leagueAfId : null,
    },
    home: team(item.teams.home, colorOf(item.teams.home.id)),
    away: team(item.teams.away, colorOf(item.teams.away.id)),
    homeGoals: item.goals.home,
    awayGoals: item.goals.away,
    venue: item.fixture.venue && (item.fixture.venue.id !== null || item.fixture.venue.name)
      ? { id: sid(item.fixture.venue.id), name: item.fixture.venue.name, city: item.fixture.venue.city }
      : null,
  };
  if (!item.events && !item.lineups && !item.statistics) return summary;
  const events: ProviderEvent[] = [];
  for (const e of item.events ?? []) {
    const type = mapEventType(e.type, e.detail);
    if (!type || e.team.id === null || e.time.elapsed === null) continue;
    events.push({
      minute: e.time.elapsed,
      extra: e.time.extra ?? null,
      teamId: String(e.team.id),
      playerId: sid(e.player?.id ?? null),
      playerName: e.player?.name ?? null,
      assistId: sid(e.assist?.id ?? null),
      assistName: e.assist?.name ?? null,
      type,
      detail: e.detail,
      comments: e.comments ?? null,
    });
  }
  const lineups: ProviderLineup[] = (item.lineups ?? []).map((l) => ({
    teamId: String(l.team.id),
    formation: l.formation ?? null,
    coachId: sid(l.coach?.id ?? null),
    coachName: l.coach?.name ?? null,
    players: [
      ...l.startXI.map(({ player: p }) => ({ id: sid(p.id), name: p.name, number: p.number, pos: p.pos, grid: p.grid, starter: true })),
      ...l.substitutes.map(({ player: p }) => ({ id: sid(p.id), name: p.name, number: p.number, pos: p.pos, grid: null, starter: false })),
    ],
  }));
  const stats: ProviderStat[] = [];
  for (const s of item.statistics ?? []) {
    for (const st of s.statistics) stats.push({ teamId: String(s.team.id), key: statKey(st.type), ...statValue(st.value) });
  }
  return { ...summary, details: { events, lineups, stats } };
}

export function parseAfFixtures(body: unknown, provider: XrefProvider = "apifootball"): ProviderFixture[] {
  const items = (body as AfEnvelope<AfFixtureItem> | null)?.response;
  return Array.isArray(items) ? items.map((i) => parseAfFixture(i, provider)) : [];
}

/** API-Football adapter (§8.1). VERIFY (unresolved, no key): `ids` max = 20 per documentation. */
export class ApiFootballProvider implements LiveProvider {
  readonly name = "apifootball" as const;
  static readonly IDS_MAX = 20;
  constructor(private readonly client: BudgetedClient) {}

  private async get(endpoint: string, params: Record<string, string | number | undefined>, ctx: CallCtx) {
    return this.client.call("apifootball", ctx.pool, endpoint, params, { showcaseWindowId: ctx.showcaseWindowId ?? null });
  }

  async fetchLive(ctx: CallCtx = { pool: "auto_live" }): Promise<ProviderFixtureSummary[]> {
    return parseAfFixtures((await this.get("/fixtures", { live: "all" }, ctx)).body);
  }

  async fetchDetails(ids: string[], ctx: CallCtx = { pool: "auto_live" }): Promise<ProviderFixtureDetail[]> {
    const list = ids.slice(0, ApiFootballProvider.IDS_MAX);
    if (!list.length) return [];
    const parsed = parseAfFixtures((await this.get("/fixtures", { ids: list.join("-") }, ctx)).body);
    return parsed.map((p) => ({ ...p, details: p.details ?? { events: [], lineups: [], stats: [] } }));
  }

  async fetchByDate(dateISO: string, ctx: CallCtx = { pool: "auto_reference" }): Promise<ProviderFixtureSummary[]> {
    return parseAfFixtures((await this.get("/fixtures", { date: dateISO }, ctx)).body);
  }

  async fetchLeagueTeams(leagueId: string, season: number, ctx: CallCtx = { pool: "manual" }): Promise<ProviderTeam[]> {
    const body = (await this.get("/teams", { league: leagueId, season }, ctx)).body as AfEnvelope<{ team: AfTeam & { country?: string } }>;
    return (body?.response ?? []).map((r) => team(r.team));
  }

  /** `/status` (account + quota info) — used by the probe. */
  async status(ctx: CallCtx = { pool: "manual" }) {
    return this.get("/status", {}, ctx);
  }
}
