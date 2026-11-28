import type { FixtureStatus } from "@pw/contracts";
import type { BudgetedClient } from "../budget/client.ts";
import type {
  CallCtx, LiveProvider, ProviderEvent, ProviderFixture, ProviderFixtureDetail, ProviderFixtureSummary, ProviderTeam,
} from "../types.ts";

// football-data.org v4 shapes (subset)
type FdTeam = { id: number; name: string; shortName?: string | null; tla?: string | null; crest?: string | null };
type FdPerson = { id: number | null; name: string | null } | null;
export type FdMatch = {
  id: number;
  utcDate: string;
  status: string;
  minute?: number | string | null;
  matchday?: number | null;
  stage?: string | null;
  season?: { startDate?: string } | null;
  area?: { name?: string | null } | null;
  competition: { id: number; name: string; code?: string | null; emblem?: string | null };
  homeTeam: FdTeam;
  awayTeam: FdTeam;
  score: { fullTime: { home: number | null; away: number | null } };
  venue?: string | null;
  goals?: { minute: number; injuryTime?: number | null; type?: string; team: { id: number }; scorer: FdPerson; assist: FdPerson }[];
  bookings?: { minute: number; team: { id: number }; player: FdPerson; card: string }[];
  substitutions?: { minute: number; team: { id: number }; playerOut: FdPerson; playerIn: FdPerson }[];
};

export function mapFdStatus(status: string, minute: number | null): FixtureStatus {
  switch (status) {
    case "IN_PLAY":
      return minute !== null && minute > 45 ? "2H" : "1H";
    case "PAUSED":
      return "HT";
    case "FINISHED":
      return "FT";
    case "POSTPONED":
      return "PST";
    case "CANCELLED":
      return "CANC";
    case "SUSPENDED":
      return "SUSP";
    case "AWARDED":
      return "AWD";
    case "LIVE":
      return "LIVE";
    default:
      return "NS";
  }
}

const team = (t: FdTeam): ProviderTeam => ({ id: String(t.id), name: t.shortName || t.name, code: t.tla ?? null, logo: t.crest ?? null });

export function parseFdMatch(m: FdMatch): ProviderFixture {
  const minute = m.minute === null || m.minute === undefined ? null : Number.parseInt(String(m.minute), 10);
  const summary: ProviderFixtureSummary = {
    provider: "footballdata",
    id: String(m.id),
    kickoffUtc: new Date(m.utcDate).toISOString(),
    status: mapFdStatus(m.status, Number.isFinite(minute) ? minute : null),
    elapsed: Number.isFinite(minute) ? minute : null,
    league: {
      id: String(m.competition.code ?? m.competition.id),
      name: m.competition.name,
      country: m.area?.name ?? null,
      logo: m.competition.emblem ?? null,
      season: m.season?.startDate ? Number(m.season.startDate.slice(0, 4)) : new Date(m.utcDate).getUTCFullYear(),
      round: m.matchday ? `Matchday ${m.matchday}` : (m.stage ?? null),
      afId: null,
    },
    home: team(m.homeTeam),
    away: team(m.awayTeam),
    homeGoals: m.score.fullTime.home,
    awayGoals: m.score.fullTime.away,
    venue: m.venue ? { id: null, name: m.venue, city: null } : null,
  };
  if (!m.goals && !m.bookings && !m.substitutions) return summary;
  const events: ProviderEvent[] = [];
  const pid = (p: FdPerson) => (p?.id ? String(p.id) : null);
  for (const g of m.goals ?? [])
    events.push({
      minute: g.minute, extra: g.injuryTime ?? null, teamId: String(g.team.id), playerId: pid(g.scorer), playerName: g.scorer?.name ?? null,
      assistId: pid(g.assist), assistName: g.assist?.name ?? null, type: "goal",
      detail: g.type === "OWN" ? "Own Goal" : g.type === "PENALTY" ? "Penalty" : "Normal Goal", comments: null,
    });
  for (const b of m.bookings ?? [])
    events.push({
      minute: b.minute, extra: null, teamId: String(b.team.id), playerId: pid(b.player), playerName: b.player?.name ?? null, assistId: null, assistName: null,
      type: "card", detail: b.card === "YELLOW" ? "Yellow Card" : "Red Card", comments: b.card === "YELLOW_RED" ? "Second Yellow card" : null,
    });
  let n = 0;
  for (const s of m.substitutions ?? [])
    events.push({
      minute: s.minute, extra: null, teamId: String(s.team.id), playerId: pid(s.playerOut), playerName: s.playerOut?.name ?? null,
      assistId: pid(s.playerIn), assistName: s.playerIn?.name ?? null, type: "subst", detail: `Substitution ${++n}`, comments: null,
    });
  return { ...summary, details: { events, lineups: [], stats: [] } };
}

export function parseFdMatches(body: unknown): ProviderFixture[] {
  const b = body as { matches?: FdMatch[] } | FdMatch | null;
  if (b && "matches" in b && Array.isArray(b.matches)) return b.matches.map(parseFdMatch);
  if (b && "id" in b && "homeTeam" in b) return [parseFdMatch(b as FdMatch)];
  return [];
}

/** football-data.org v4 adapter — fallback behind the same interface (12 competitions, 10 req/min, scores possibly delayed). */
export class FootballDataProvider implements LiveProvider {
  readonly name = "footballdata" as const;
  constructor(private readonly client: BudgetedClient) {}

  private async get(endpoint: string, params: Record<string, string | number | undefined>, ctx: CallCtx) {
    return this.client.call("footballdata", ctx.pool, endpoint, params, { showcaseWindowId: ctx.showcaseWindowId ?? null });
  }

  async fetchLive(ctx: CallCtx = { pool: "auto_live" }): Promise<ProviderFixtureSummary[]> {
    return parseFdMatches((await this.get("/matches", { status: "LIVE" }, ctx)).body);
  }

  async fetchDetails(ids: string[], ctx: CallCtx = { pool: "auto_live" }): Promise<ProviderFixtureDetail[]> {
    if (!ids.length) return [];
    const parsed = parseFdMatches((await this.get("/matches", { ids: ids.slice(0, 20).join(",") }, ctx)).body);
    return parsed.map((p) => ({ ...p, details: p.details ?? { events: [], lineups: [], stats: [] } }));
  }

  async fetchByDate(dateISO: string, ctx: CallCtx = { pool: "auto_reference" }): Promise<ProviderFixtureSummary[]> {
    const next = new Date(Date.parse(`${dateISO}T00:00:00Z`) + 86400e3).toISOString().slice(0, 10);
    return parseFdMatches((await this.get("/matches", { dateFrom: dateISO, dateTo: next }, ctx)).body).filter((f) => f.kickoffUtc.startsWith(dateISO));
  }

  async fetchLeagueTeams(leagueId: string, season: number, ctx: CallCtx = { pool: "manual" }): Promise<ProviderTeam[]> {
    const body = (await this.get(`/competitions/${encodeURIComponent(leagueId)}/teams`, { season }, ctx)).body as { teams?: FdTeam[] };
    return (body?.teams ?? []).map(team);
  }
}
