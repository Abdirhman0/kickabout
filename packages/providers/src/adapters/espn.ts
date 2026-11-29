import type { FixtureStatus } from "@pw/contracts";
import { isPlaceholderLogo } from "../http/hosts.ts";
import type { OpenClient } from "../open/client.ts";
import type { TrackedCompetition } from "../open/competitions.ts";
import {
  statValue, type ProviderEvent, type ProviderFixture, type ProviderFixtureDetail, type ProviderH2H, type ProviderLeague, type ProviderLineup,
  type ProviderLineupPlayer, type ProviderStat, type ProviderTeam,
} from "../types.ts";

// ── ESPN site API v2 shapes (only the fields we read; verified 2026-11-29) ──
type EspnLogo = { href?: string; rel?: string[] };
export type EspnTeam = {
  id: string;
  displayName?: string;
  shortDisplayName?: string;
  name?: string;
  abbreviation?: string;
  color?: string;
  alternateColor?: string;
  logo?: string;
  logos?: EspnLogo[];
};
type EspnStatusType = { name?: string; state?: string; completed?: boolean; description?: string; detail?: string; shortDetail?: string };
type EspnStatus = { clock?: number; displayClock?: string; period?: number; type?: EspnStatusType };
type EspnAthlete = { id?: string; displayName?: string; shortName?: string };
type EspnDetail = {
  type?: { id?: string; text?: string };
  clock?: { value?: number; displayValue?: string };
  team?: { id?: string };
  scoringPlay?: boolean;
  redCard?: boolean;
  yellowCard?: boolean;
  penaltyKick?: boolean;
  ownGoal?: boolean;
  shootout?: boolean;
  athletesInvolved?: EspnAthlete[];
};
type EspnCompetitor = { id: string; homeAway: "home" | "away"; score?: string | number | { value?: number; displayValue?: string }; team: EspnTeam };
type EspnVenue = { id?: string; fullName?: string; address?: { city?: string; country?: string } };
export type EspnCompetition = {
  id: string;
  date: string;
  status?: EspnStatus;
  venue?: EspnVenue;
  competitors: EspnCompetitor[];
  details?: EspnDetail[];
};
export type EspnEvent = { id: string; date: string; season?: { year?: number; slug?: string }; competitions: EspnCompetition[]; status?: EspnStatus };
export type EspnLeague = { id?: string; name?: string; abbreviation?: string; slug?: string; logos?: EspnLogo[]; season?: { year?: number } };
export type EspnScoreboard = { leagues?: EspnLeague[]; events?: EspnEvent[] };

type EspnKeyEvent = {
  id?: string;
  type?: { id?: string; text?: string; type?: string };
  text?: string;
  clock?: { value?: number; displayValue?: string };
  period?: { number?: number };
  team?: { id?: string };
  participants?: { athlete?: EspnAthlete }[];
  scoringPlay?: boolean;
  shootout?: boolean;
};
type EspnRosterEntry = {
  starter?: boolean;
  jersey?: string;
  athlete?: EspnAthlete;
  position?: { abbreviation?: string; name?: string };
  formationPlace?: string;
  subbedIn?: boolean;
};
export type EspnSummary = {
  header?: { id?: string; season?: { year?: number }; league?: EspnLeague; competitions?: (EspnCompetition & { competitors: (EspnCompetitor & { team: EspnTeam })[] })[] };
  gameInfo?: { venue?: EspnVenue };
  keyEvents?: EspnKeyEvent[];
  rosters?: { homeAway?: string; team?: EspnTeam; formation?: string; roster?: EspnRosterEntry[] }[];
  boxscore?: { teams?: { team?: EspnTeam; statistics?: { name?: string; displayValue?: string; label?: string }[] }[] };
  seasonseries?: { type?: string; title?: string; events?: { id?: string; date?: string; competitors?: { homeAway?: string; score?: string; team?: EspnTeam }[] }[] }[];
  headToHeadGames?: { team?: EspnTeam; events?: { id?: string; gameDate?: string; homeTeamId?: string; awayTeamId?: string; homeTeamScore?: string; awayTeamScore?: string; opponent?: EspnTeam; leagueName?: string }[] }[];
};

// ── status / clock ──────────────────────────────────────────────────────────
const STATUS_MAP: Record<string, FixtureStatus> = {
  STATUS_SCHEDULED: "NS",
  STATUS_DELAYED: "NS",
  STATUS_FIRST_HALF: "1H",
  STATUS_HALFTIME: "HT",
  STATUS_SECOND_HALF: "2H",
  STATUS_END_OF_REGULATION: "BT",
  STATUS_OVERTIME: "ET",
  STATUS_FIRST_HALF_EXTRA_TIME: "ET",
  STATUS_HALFTIME_ET: "BT",
  STATUS_SECOND_HALF_EXTRA_TIME: "ET",
  STATUS_END_OF_EXTRATIME: "BT",
  STATUS_SHOOTOUT: "P",
  STATUS_FULL_TIME: "FT",
  STATUS_FINAL: "FT",
  STATUS_FINAL_AET: "AET",
  STATUS_FINAL_ET: "AET",
  STATUS_FINAL_PEN: "PEN",
  STATUS_POSTPONED: "PST",
  STATUS_CANCELED: "CANC",
  STATUS_ABANDONED: "ABD",
  STATUS_SUSPENDED: "SUSP",
  STATUS_FORFEIT: "AWD",
};

export function mapEspnStatus(s: EspnStatus | undefined): FixtureStatus {
  const name = s?.type?.name ?? "";
  const mapped = STATUS_MAP[name];
  if (mapped) return mapped;
  const state = s?.type?.state;
  if (state === "in") return s?.period === 1 ? "1H" : s?.period === 2 ? "2H" : (s?.period ?? 0) > 2 ? "ET" : "LIVE";
  if (state === "post") return "FT";
  return "NS";
}

/** "45'+2'" → {minute 45, extra 2}; "67'" → {67, null}; "" → null. */
export function parseClock(display: string | undefined | null): { minute: number; extra: number | null } | null {
  if (!display) return null;
  const m = /^(\d+)'?(?:\s*\+\s*(\d+)'?)?/.exec(display.trim());
  if (!m) return null;
  return { minute: Number(m[1]), extra: m[2] ? Number(m[2]) : null };
}

const LIVE_STATES = new Set<FixtureStatus>(["1H", "2H", "ET", "LIVE"]);

// ── shared helpers ──────────────────────────────────────────────────────────
const color = (c: string | undefined) => (c && /^[0-9a-f]{6}$/i.test(c) ? `#${c.toUpperCase()}` : null);
const pickLogo = (t: EspnTeam): string | null => {
  const l = t.logo ?? t.logos?.find((x) => x.rel?.includes("default"))?.href ?? t.logos?.[0]?.href ?? null;
  return isPlaceholderLogo(l) ? null : l;
};
export function espnTeam(t: EspnTeam, country: string | null): ProviderTeam {
  const name = t.displayName ?? t.name ?? t.shortDisplayName ?? "?";
  return {
    id: String(t.id),
    name,
    code: t.abbreviation ? t.abbreviation.toUpperCase() : null,
    logo: pickLogo(t),
    country,
    primaryColor: color(t.color),
    secondaryColor: color(t.alternateColor),
  };
}
const scoreOf = (s: EspnCompetitor["score"]): number | null => {
  if (s === undefined || s === null || s === "") return null;
  const v = typeof s === "object" ? (s.value ?? s.displayValue) : s;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function espnLeague(comp: TrackedCompetition, l: EspnLeague | undefined, seasonYear: number | undefined): ProviderLeague {
  const logo = l?.logos?.find((x) => x.rel?.includes("default"))?.href ?? l?.logos?.[0]?.href ?? null;
  return {
    id: comp.providerId,
    name: comp.name || l?.abbreviation || l?.name || comp.providerId,
    country: comp.country,
    logo: isPlaceholderLogo(logo) ? null : logo,
    season: seasonYear ?? l?.season?.year ?? new Date().getUTCFullYear(),
    round: null,
    afId: null,
    competitionKey: comp.key,
    priority: comp.priority,
    kind: comp.kind,
  };
}

/** Goal/card detail strings aligned with the API-Football convention so dedupe keys match across scoreboard and summary. */
function eventFromFlags(f: { text: string; scoring: boolean; own: boolean; pen: boolean; red: boolean; yellow: boolean; shootout: boolean }): { type: ProviderEvent["type"]; detail: string } | null {
  if (f.shootout) return null;
  const t = f.text.toLowerCase();
  if (f.scoring || /goal/.test(t)) {
    if (/miss|saved/.test(t)) return null;
    return { type: "goal", detail: f.own || /own/.test(t) ? "Own Goal" : f.pen || /penalty/.test(t) ? "Penalty" : "Normal Goal" };
  }
  if (f.red || /red card/.test(t)) return { type: "card", detail: "Red Card" };
  if (f.yellow || /yellow/.test(t)) return { type: "card", detail: "Yellow Card" };
  if (/substitution/.test(t)) return { type: "subst", detail: "Substitution" };
  if (/(^|\s)var(\s|$)|video review/.test(t)) return { type: "var", detail: f.text };
  return null;
}

function scoreboardEvents(c: EspnCompetition): ProviderEvent[] {
  const out: ProviderEvent[] = [];
  for (const d of c.details ?? []) {
    const ev = eventFromFlags({
      text: d.type?.text ?? "", scoring: !!d.scoringPlay, own: !!d.ownGoal, pen: !!d.penaltyKick, red: !!d.redCard, yellow: !!d.yellowCard, shootout: !!d.shootout,
    });
    const clk = parseClock(d.clock?.displayValue);
    if (!ev || !clk || !d.team?.id) continue;
    const a = d.athletesInvolved?.[0];
    out.push({ minute: clk.minute, extra: clk.extra, teamId: String(d.team.id), playerId: a?.id ?? null, playerName: a?.displayName ?? null, assistId: null, assistName: null, ...ev, comments: null });
  }
  return out;
}

/** One scoreboard event → ProviderFixture (with goal/card events from `competitions[0].details`). */
export function parseEspnEvent(e: EspnEvent, comp: TrackedCompetition, league: ProviderLeague): ProviderFixture | null {
  const c = e.competitions?.[0];
  if (!c) return null;
  const home = c.competitors.find((x) => x.homeAway === "home");
  const away = c.competitors.find((x) => x.homeAway === "away");
  if (!home || !away) return null;
  const st = c.status ?? e.status;
  const status = mapEspnStatus(st);
  const clk = parseClock(st?.displayClock);
  const started = status !== "NS" && status !== "PST" && status !== "CANC";
  const venueCountry = c.venue?.address?.country ?? null;
  const country = comp.country ?? venueCountry;
  return {
    provider: "espn",
    id: String(e.id),
    kickoffUtc: new Date(c.date ?? e.date).toISOString(),
    status,
    elapsed: LIVE_STATES.has(status) ? (clk?.minute ?? null) : status === "HT" ? 45 : null,
    league: { ...league, season: e.season?.year ?? league.season },
    home: espnTeam(home.team, country),
    away: espnTeam(away.team, country),
    homeGoals: started ? scoreOf(home.score) : null,
    awayGoals: started ? scoreOf(away.score) : null,
    venue: c.venue && (c.venue.id || c.venue.fullName) ? { id: c.venue.id ?? null, name: c.venue.fullName ?? null, city: c.venue.address?.city ?? null } : null,
    statusLong: st?.type?.description ?? null,
    minuteLabel: LIVE_STATES.has(status) ? (st?.displayClock ?? null) : (st?.type?.shortDetail ?? null),
    details: { events: scoreboardEvents(c), lineups: [], stats: [], authoritativeTypes: c.details ? ["goal", "card"] : [] },
  };
}

export function parseEspnScoreboard(body: unknown, comp: TrackedCompetition): { league: ProviderLeague; fixtures: ProviderFixture[] } {
  const b = (body ?? {}) as EspnScoreboard;
  const league = espnLeague(comp, b.leagues?.[0], b.leagues?.[0]?.season?.year);
  const fixtures = (b.events ?? []).map((e) => parseEspnEvent(e, comp, league)).filter((x): x is ProviderFixture => !!x);
  return { league, fixtures };
}

// ── summary (match details) ─────────────────────────────────────────────────
const STAT_KEYS: Record<string, string> = {
  shotsOnTarget: "shots_on_goal",
  totalShots: "total_shots",
  blockedShots: "blocked_shots",
  wonCorners: "corner_kicks",
  possessionPct: "ball_possession",
  foulsCommitted: "fouls",
  yellowCards: "yellow_cards",
  redCards: "red_cards",
  offsides: "offsides",
  saves: "goalkeeper_saves",
  totalPasses: "total_passes",
  accuratePasses: "passes_accurate",
  passPct: "passes_pct",
  totalCrosses: "total_crosses",
  accurateCrosses: "accurate_crosses",
  totalTackles: "total_tackles",
  interceptions: "interceptions",
};
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

export function parseEspnStats(s: EspnSummary): ProviderStat[] {
  const out: ProviderStat[] = [];
  for (const t of s.boxscore?.teams ?? []) {
    const teamId = t.team?.id;
    if (!teamId) continue;
    const vals = new Map<string, number | null>();
    for (const st of t.statistics ?? []) {
      if (!st.name) continue;
      const key = STAT_KEYS[st.name] ?? snake(st.name);
      let v = statValue(st.displayValue ?? null);
      // ESPN reports *Pct ratios as 0..1 (passPct "0.8"); possession is already a percentage
      if (/Pct$/.test(st.name) && st.name !== "possessionPct" && v.valueNum !== null && v.valueNum <= 1) v = { valueNum: Math.round(v.valueNum * 1000) / 10, valueText: v.valueText };
      vals.set(key, v.valueNum);
      out.push({ teamId: String(teamId), key, ...v });
    }
    const total = vals.get("total_shots");
    const on = vals.get("shots_on_goal");
    if (total !== undefined && total !== null && on !== undefined && on !== null)
      out.push({ teamId: String(teamId), key: "shots_off_goal", valueNum: Math.max(0, total - on - (vals.get("blocked_shots") ?? 0)), valueText: null });
  }
  return out;
}

export function parseEspnKeyEvents(s: EspnSummary): ProviderEvent[] {
  const out: ProviderEvent[] = [];
  for (const k of s.keyEvents ?? []) {
    const tt = `${k.type?.type ?? ""} ${k.type?.text ?? ""}`;
    const ev = eventFromFlags({
      text: tt.replace(/-/g, " "), scoring: !!k.scoringPlay, own: /own/i.test(tt), pen: /penalty/i.test(tt), red: /red/i.test(tt), yellow: /yellow/i.test(tt), shootout: !!k.shootout,
    });
    const clk = parseClock(k.clock?.displayValue);
    if (!ev || !clk || !k.team?.id) continue;
    const p0 = k.participants?.[0]?.athlete;
    const p1 = k.participants?.[1]?.athlete;
    const isGoal = ev.type === "goal" && ev.detail !== "Own Goal";
    out.push({
      minute: clk.minute, extra: clk.extra, teamId: String(k.team.id), ...ev,
      playerId: p0?.id ?? null, playerName: p0?.displayName ?? null,
      // goals: 2nd participant = assist; substitutions: 1st = player in, 2nd = player out
      assistId: isGoal || ev.type === "subst" ? (p1?.id ?? null) : null,
      assistName: isGoal || ev.type === "subst" ? (p1?.displayName ?? null) : null,
      comments: ev.type === "subst" ? "player = in, assist = out" : null,
    });
  }
  return out;
}

/** Position abbreviation → line rank (0 = goal) and lateral order for an approximate "row:col" grid. */
function posRank(abbr: string): { line: number; lat: number } {
  const a = abbr.toUpperCase();
  const lat = /-L$|^L|LW|LB|LM/.test(a) ? 0 : /-R$|^R|RW|RB|RM/.test(a) ? 2 : 1;
  if (a === "G" || a === "GK") return { line: 0, lat: 1 };
  if (/^(CD|CB|D|LB|RB|LWB|RWB|SW)/.test(a) || /^CD-/.test(a)) return { line: 1, lat };
  if (/^(DM|CDM)/.test(a)) return { line: 2, lat };
  if (/^(CM|M|LM|RM)/.test(a)) return { line: 3, lat };
  if (/^(AM|CAM)/.test(a)) return { line: 4, lat };
  if (/^(F|CF|ST|LF|RF|LW|RW|SS)/.test(a)) return { line: 5, lat };
  return { line: 3, lat };
}

/** Approximate AF-style grid ("row:col", row 1 = goalkeeper) from formation + position abbreviations. */
export function approximateGrid(formation: string | null, starters: { pos: string | null }[]): (string | null)[] {
  const lines = (formation ?? "").split("-").map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0);
  if (!lines.length || lines.reduce((a, b) => a + b, 0) + 1 !== starters.length) return starters.map(() => null);
  const order = starters
    .map((p, i) => ({ i, ...posRank(p.pos ?? "") }))
    .sort((a, b) => a.line - b.line || a.lat - b.lat || a.i - b.i);
  const grid: (string | null)[] = starters.map(() => null);
  let k = 0;
  grid[order[k++]!.i] = "1:1";
  lines.forEach((n, row) => {
    for (let col = 1; col <= n; col++) grid[order[k++]!.i] = `${row + 2}:${col}`;
  });
  return grid;
}

export function parseEspnLineups(s: EspnSummary): ProviderLineup[] {
  return (s.rosters ?? [])
    .filter((r) => r.team?.id && r.roster?.length)
    .map((r) => {
      const entries = r.roster!;
      const starters = entries.filter((p) => p.starter);
      const subs = entries.filter((p) => !p.starter);
      const formation = r.formation ?? null;
      const grid = approximateGrid(formation, starters.map((p) => ({ pos: p.position?.abbreviation ?? null })));
      const pl = (p: EspnRosterEntry, starter: boolean, g: string | null): ProviderLineupPlayer => ({
        id: p.athlete?.id ?? null,
        name: p.athlete?.displayName ?? "?",
        number: p.jersey && Number.isFinite(Number(p.jersey)) ? Number(p.jersey) : null,
        pos: p.position?.abbreviation && p.position.abbreviation !== "SUB" ? p.position.abbreviation : null,
        grid: g,
        starter,
      });
      return {
        teamId: String(r.team!.id),
        formation,
        coachId: null,
        coachName: null,
        players: [...starters.map((p, i) => pl(p, true, grid[i] ?? null)), ...subs.map((p) => pl(p, false, null))],
      };
    });
}

export function parseEspnH2H(s: EspnSummary, max = 10): ProviderH2H[] {
  const out: ProviderH2H[] = [];
  for (const series of s.seasonseries ?? []) {
    for (const ev of series.events ?? []) {
      const h = ev.competitors?.find((c) => c.homeAway === "home");
      const a = ev.competitors?.find((c) => c.homeAway === "away");
      if (!ev.id || !ev.date || !h?.team || !a?.team) continue;
      out.push({
        id: String(ev.id),
        dateUtc: new Date(ev.date).toISOString(),
        competition: null,
        homeName: h.team.displayName ?? "?",
        awayName: a.team.displayName ?? "?",
        homeLogo: pickLogo(h.team),
        awayLogo: pickLogo(a.team),
        homeGoals: scoreOf(h.score),
        awayGoals: scoreOf(a.score),
      });
    }
  }
  const seen = new Set<string>();
  return out
    .filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
    .sort((x, y) => y.dateUtc.localeCompare(x.dateUtc))
    .slice(0, max);
}

/** Summary → full fixture (header carries status/score/teams, so it stands alone). */
export function parseEspnSummary(body: unknown, comp: TrackedCompetition, eventId: string): ProviderFixtureDetail | null {
  const s = (body ?? {}) as EspnSummary;
  const c = s.header?.competitions?.[0];
  if (!c) return null;
  const league = espnLeague(comp, s.header?.league, s.header?.season?.year);
  const base = parseEspnEvent({ id: eventId, date: c.date, season: s.header?.season, competitions: [{ ...c, venue: c.venue ?? s.gameInfo?.venue }] }, comp, league);
  if (!base) return null;
  // summary key events are a superset of the scoreboard details (adds substitutions + assists)
  const events = parseEspnKeyEvents(s);
  return {
    ...base,
    h2h: parseEspnH2H(s),
    details: {
      events: events.length ? events : (base.details?.events ?? []),
      lineups: parseEspnLineups(s),
      stats: parseEspnStats(s),
      authoritativeTypes: events.length ? ["goal", "card", "subst"] : (base.details?.authoritativeTypes ?? []),
    },
  };
}

/** ESPN adapter: 1 call per (league, date) scoreboard; 1 call per match summary. */
export class EspnSource {
  readonly name = "espn" as const;
  constructor(private readonly client: OpenClient) {}

  /** `date` = YYYY-MM-DD (ESPN wants YYYYMMDD; date ranges are refused for soccer → one call per day). */
  async scoreboard(comp: TrackedCompetition, date: string) {
    const r = await this.client.get("espn", `/${comp.providerId}/scoreboard`, { dates: date.replace(/-/g, "") });
    return parseEspnScoreboard(r.body, comp);
  }

  async summary(comp: TrackedCompetition, eventId: string): Promise<ProviderFixtureDetail | null> {
    const r = await this.client.get("espn", `/${comp.providerId}/summary`, { event: eventId });
    return parseEspnSummary(r.body, comp, eventId);
  }
}
