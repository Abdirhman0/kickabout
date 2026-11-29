import type { FixtureStatus } from "@pw/contracts";
import type { OpenClient } from "../open/client.ts";
import type { TrackedCompetition } from "../open/competitions.ts";
import type { ProviderFixture, ProviderLeague, ProviderTeam } from "../types.ts";

// ── TheSportsDB v1 shapes (free test key "123"; verified 2026-11-29) ─────────
export type TsdbEvent = {
  idEvent: string;
  strTimestamp?: string | null;
  dateEvent?: string | null;
  strTime?: string | null;
  idLeague?: string | null;
  strLeague?: string | null;
  strLeagueBadge?: string | null;
  strSeason?: string | null;
  intRound?: string | null;
  strHomeTeam: string;
  strAwayTeam: string;
  idHomeTeam: string;
  idAwayTeam: string;
  strHomeTeamBadge?: string | null;
  strAwayTeamBadge?: string | null;
  intHomeScore?: string | null;
  intAwayScore?: string | null;
  strStatus?: string | null;
  strProgress?: string | null;
  strPostponed?: string | null;
  idVenue?: string | null;
  strVenue?: string | null;
  strCity?: string | null;
  strCountry?: string | null;
};
export type TsdbTeam = { idTeam: string; strTeam: string; strTeamShort?: string | null; strBadge?: string | null; strCountry?: string | null; strSport?: string | null; strColour1?: string | null; strColour2?: string | null };

const STATUS: Record<string, FixtureStatus> = {
  NS: "NS", "NOT STARTED": "NS", TBD: "NS", "1H": "1H", HT: "HT", "2H": "2H", ET: "ET", BT: "BT", P: "P", PEN: "PEN", "PEN LIVE": "P", FT: "FT",
  "MATCH FINISHED": "FT", AET: "AET", AP: "PEN", PST: "PST", POSTPONED: "PST", CANC: "CANC", CANCELLED: "CANC", ABD: "ABD", SUSP: "SUSP", INT: "INT",
  AWD: "AWD", WO: "WO", LIVE: "LIVE",
};
const LONG: Partial<Record<FixtureStatus, string>> = {
  NS: "Scheduled", "1H": "First Half", HT: "Halftime", "2H": "Second Half", ET: "Extra Time", P: "Penalties", FT: "Full Time", AET: "After Extra Time",
  PEN: "Final (Penalties)", PST: "Postponed", CANC: "Cancelled", ABD: "Abandoned", SUSP: "Suspended", LIVE: "In Progress",
};

export function mapTsdbStatus(e: Pick<TsdbEvent, "strStatus" | "strPostponed" | "intHomeScore">): FixtureStatus {
  if ((e.strPostponed ?? "").toLowerCase() === "yes") return "PST";
  const s = (e.strStatus ?? "").trim().toUpperCase();
  return STATUS[s] ?? (s === "" ? "NS" : "NS");
}

const num = (v: string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
/** "Al-Nasr SC" → "NAS", "Qadsia" → "QAD" (TheSportsDB events carry no abbreviation). */
export function tsdbShort(name: string): string {
  const words = name.replace(/\b(al|el|fc|sc|club|cf)\b[-\s]?/gi, " ").replace(/[^A-Za-z\s]/g, " ").trim().split(/\s+/).filter(Boolean);
  const w = words.length ? words : [name.replace(/[^A-Za-z]/g, "")];
  return (w.length >= 3 ? w.slice(0, 3).map((x) => x[0]).join("") : (w[0] ?? "").slice(0, 3)).toUpperCase() || "TBD";
}

const team = (id: string, name: string, badge: string | null | undefined, country: string | null): ProviderTeam => ({
  id: String(id), name, code: tsdbShort(name), logo: badge || null, country, primaryColor: null, secondaryColor: null,
});

export function tsdbLeague(comp: TrackedCompetition, e?: TsdbEvent): ProviderLeague {
  const year = Number((e?.strSeason ?? "").slice(0, 4));
  return {
    id: comp.providerId,
    name: comp.name || e?.strLeague || comp.providerId,
    country: comp.country || e?.strCountry || null,
    logo: e?.strLeagueBadge ?? null,
    season: Number.isFinite(year) && year > 1900 ? year : new Date().getUTCFullYear(),
    round: e?.intRound ? `Round ${e.intRound}` : null,
    afId: null,
    competitionKey: comp.key,
    priority: comp.priority,
    kind: comp.kind,
  };
}

/** strTimestamp is UTC without a zone suffix ("2026-11-29T16:40:00"). */
function kickoff(e: TsdbEvent): string | null {
  const raw = e.strTimestamp || (e.dateEvent ? `${e.dateEvent}T${e.strTime || "00:00:00"}` : null);
  if (!raw) return null;
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function parseTsdbEvent(e: TsdbEvent, comp: TrackedCompetition): ProviderFixture | null {
  const k = kickoff(e);
  if (!k || !e.idEvent || !e.idHomeTeam || !e.idAwayTeam) return null;
  const status = mapTsdbStatus(e);
  const started = !["NS", "PST", "CANC"].includes(status);
  const country = comp.country || e.strCountry || null;
  const progress = num(e.strProgress ?? null);
  return {
    provider: "thesportsdb",
    id: String(e.idEvent),
    kickoffUtc: k,
    status,
    elapsed: ["1H", "2H", "ET", "LIVE"].includes(status) ? progress : status === "HT" ? 45 : null,
    league: tsdbLeague(comp, e),
    home: team(e.idHomeTeam, e.strHomeTeam, e.strHomeTeamBadge, country),
    away: team(e.idAwayTeam, e.strAwayTeam, e.strAwayTeamBadge, country),
    homeGoals: started ? num(e.intHomeScore) : null,
    awayGoals: started ? num(e.intAwayScore) : null,
    venue: e.strVenue ? { id: e.idVenue ?? null, name: e.strVenue, city: e.strCity ?? null } : null,
    statusLong: LONG[status] ?? e.strStatus ?? null,
    minuteLabel: progress !== null && ["1H", "2H", "ET", "LIVE"].includes(status) ? `${progress}'` : (e.strStatus ?? null),
  };
}

export function parseTsdbEvents(body: unknown, comp: TrackedCompetition): ProviderFixture[] {
  const events = (body as { events?: TsdbEvent[] | null } | null)?.events;
  if (!Array.isArray(events)) return [];
  return events
    .filter((e) => !comp.providerId || !e.idLeague || String(e.idLeague) === comp.providerId)
    .map((e) => parseTsdbEvent(e, comp))
    .filter((x): x is ProviderFixture => !!x);
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Best badge match of a `searchteams.php` response for a team name (exact normalised name, soccer, optional country). */
export function pickTsdbBadge(body: unknown, name: string, country?: string | null): { id: string; badge: string } | null {
  const teams = (body as { teams?: TsdbTeam[] | null } | null)?.teams;
  if (!Array.isArray(teams)) return null;
  const n = norm(name);
  const cands = teams.filter((t) => (t.strSport ?? "Soccer") === "Soccer" && t.strBadge && (norm(t.strTeam) === n || norm(t.strTeamShort ?? "") === n));
  const best = cands.find((t) => !country || !t.strCountry || norm(t.strCountry) === norm(country)) ?? null;
  return best ? { id: String(best.idTeam), badge: best.strBadge! } : null;
}

/** TheSportsDB adapter (free key: strict rate limit → OpenClient paces it at ≥ 10 s between calls). */
export class TheSportsDbSource {
  readonly name = "thesportsdb" as const;
  constructor(private readonly client: OpenClient) {}

  /** Events of a league on a date (eventsday.php?d=YYYY-MM-DD&l=<leagueId>; the free key returns at most a few per call). */
  async eventsDay(comp: TrackedCompetition, date: string): Promise<{ league: ProviderLeague; fixtures: ProviderFixture[] }> {
    const r = await this.client.get("thesportsdb", "/eventsday.php", { d: date, l: comp.providerId });
    const fixtures = parseTsdbEvents(r.body, comp);
    return { league: fixtures[0]?.league ?? tsdbLeague(comp), fixtures };
  }

  /** Team badge lookup by name (logo fallback for teams without a provider logo). */
  async searchBadge(name: string, country?: string | null): Promise<{ id: string; badge: string } | null> {
    const r = await this.client.get("thesportsdb", "/searchteams.php", { t: name }, { snapshot: false });
    return pickTsdbBadge(r.body, name, country);
  }
}
