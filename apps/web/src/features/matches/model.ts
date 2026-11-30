// Pure Matches model (no React): competition derivation, grouping, filtering, timeline slots, day helpers.
// Works with the v1 FixtureSummary and with the planned v2 additive fields (`competition`, `minuteLabel`, …).
import { FINISHED_STATUSES, LIVE_STATUSES, type FixtureSummary } from "@pw/contracts";

/** Competition block (v2 `CompetitionRef` shape; derived from `league` when the backend does not send it yet). */
export type Competition = {
  id: string;
  key: string | null;
  name: string;
  shortName: string | null;
  country: string | null;
  countryIso2: string | null;
  logoUrl: string | null;
  /** lower = first; null = unranked */
  priority: number | null;
};

/** v2 additive fields, all optional so v1 rows type-check. */
export type MatchFixture = FixtureSummary & {
  competition?: Partial<Competition> & { id: string; name: string };
  minuteLabel?: string | null;
  statusLong?: string;
  provider?: string | null;
};

export type ViewKey = "competition" | "timeline" | "mine" | "globe";
export const VIEWS: readonly ViewKey[] = ["competition", "timeline", "mine", "globe"];
export const isView = (v: unknown): v is ViewKey => typeof v === "string" && (VIEWS as readonly string[]).includes(v);

export type MatchState = "live" | "upcoming" | "finished" | "off";
export function matchState(f: Pick<FixtureSummary, "status">): MatchState {
  if (LIVE_STATUSES.includes(f.status)) return "live";
  if (FINISHED_STATUSES.includes(f.status)) return "finished";
  if (f.status === "PST" || f.status === "CANC" || f.status === "ABD" || f.status === "SUSP") return "off";
  return "upcoming";
}

export function competitionOf(f: MatchFixture): Competition {
  const c = f.competition;
  const l = f.league;
  return {
    id: c?.id ?? l.id,
    key: c?.key ?? null,
    name: c?.name ?? l.name,
    shortName: c?.shortName ?? l.shortName,
    country: c?.country ?? null,
    countryIso2: c?.countryIso2 ?? l.countryIso2,
    logoUrl: c?.logoUrl ?? l.logoUrl,
    // v1: tier 1 leagues first (×10 leaves room between tracked priorities)
    priority: c?.priority ?? (l.tier != null ? l.tier * 10 : null),
  };
}

/** Clock text for a row: provider label ("45'+2'") when present, otherwise derived. Latin digits always. */
export function clockText(f: MatchFixture, locale: string): string {
  const s = matchState(f);
  if (s === "upcoming") return kickoffTime(f.kickoffUtc, locale);
  if (f.minuteLabel) return f.minuteLabel;
  if (f.status === "HT" || f.status === "FT" || f.status === "AET" || f.status === "PEN") return f.status;
  if (s === "live") return f.elapsed != null ? `${f.elapsed}'` : f.status;
  return f.status;
}

export const kickoffTime = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false, numberingSystem: "latn" }).format(new Date(iso));

// ── days ────────────────────────────────────────────────────────────────────
/** Local calendar date (YYYY-MM-DD) of an instant. */
export function localDay(at: Date | number = Date.now()): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return localDay(new Date(y, m - 1, d + n, 12));
}
export const dayOf = (iso: string) => localDay(Date.parse(iso));
/** Start of a local day (ms). */
export function dayStart(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getTime();
}

// ── merge ───────────────────────────────────────────────────────────────────
/**
 * Day list (REST) + live store (WS deltas). Live rows win when their seq is newer; live rows of the same day that the
 * day list does not have yet are added. On today, replay rows from the live store are always shown (they are re-timed
 * to "now" and carry the REPLAY badge).
 */
export function mergeDay(day: string, list: MatchFixture[], live: Record<string, MatchFixture>, today: string): MatchFixture[] {
  const out = new Map<string, MatchFixture>();
  for (const f of list) out.set(f.id, f);
  for (const f of Object.values(live)) {
    const cur = out.get(f.id);
    if (cur) {
      if (f.seq >= cur.seq) out.set(f.id, { ...cur, ...f });
    } else if (dayOf(f.kickoffUtc) === day || (day === today && (f.source !== "live" || matchState(f) === "live"))) out.set(f.id, f);
  }
  return [...out.values()];
}

// ── filters ─────────────────────────────────────────────────────────────────
export type Filters = { q: string; competitions: string[]; liveOnly: boolean };

const fold = (s: string) => s.toLocaleLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export function applyFilters(list: MatchFixture[], f: Filters): MatchFixture[] {
  const q = fold(f.q.trim());
  return list.filter((x) => {
    if (f.liveOnly && matchState(x) !== "live") return false;
    if (f.competitions.length && !f.competitions.includes(competitionOf(x).id)) return false;
    if (!q) return true;
    const c = competitionOf(x);
    return [x.home.name, x.away.name, x.home.shortName, x.away.shortName, c.name, c.country ?? ""].some((s) => fold(s).includes(q));
  });
}

export type FollowSets = { teams: Set<string>; leagues: Set<string>; fixtures: Set<string> };
export const isFollowedFixture = (f: MatchFixture, s: FollowSets) =>
  s.fixtures.has(f.id) || s.teams.has(f.home.id) || s.teams.has(f.away.id) || s.leagues.has(competitionOf(f).id) || s.leagues.has(f.league.id);

// ── grouping ────────────────────────────────────────────────────────────────
const RANK: Record<MatchState, number> = { live: 0, upcoming: 1, finished: 2, off: 3 };
export const byState = (a: MatchFixture, b: MatchFixture) =>
  RANK[matchState(a)] - RANK[matchState(b)] || a.kickoffUtc.localeCompare(b.kickoffUtc) || a.home.name.localeCompare(b.home.name);

export type CompetitionGroup = { competition: Competition; fixtures: MatchFixture[]; live: number; pinned: boolean };

/** Pinned/followed competitions first, then those with live matches, then priority, country, name. */
export function groupByCompetition(list: MatchFixture[], pinned: Set<string>): CompetitionGroup[] {
  const groups = new Map<string, CompetitionGroup>();
  for (const f of list) {
    const c = competitionOf(f);
    let g = groups.get(c.id);
    if (!g) groups.set(c.id, (g = { competition: c, fixtures: [], live: 0, pinned: pinned.has(c.id) }));
    g.fixtures.push(f);
    if (matchState(f) === "live") g.live++;
  }
  const out = [...groups.values()];
  for (const g of out) g.fixtures.sort(byState);
  out.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      Number(b.live > 0) - Number(a.live > 0) ||
      (a.competition.priority ?? 999) - (b.competition.priority ?? 999) ||
      (a.competition.countryIso2 ?? "").localeCompare(b.competition.countryIso2 ?? "") ||
      a.competition.name.localeCompare(b.competition.name),
  );
  return out;
}

/** Distinct competitions of a list (for the filter), priority order. */
export function competitionsOf(list: MatchFixture[]): Competition[] {
  return groupByCompetition(list, new Set()).map((g) => g.competition);
}

// ── timeline ────────────────────────────────────────────────────────────────
export type Slot = { at: number; fixtures: MatchFixture[] };
/** Matches bucketed by exact kick-off time, ascending. */
export function timelineSlots(list: MatchFixture[]): Slot[] {
  const m = new Map<number, MatchFixture[]>();
  for (const f of list) {
    const at = Date.parse(f.kickoffUtc);
    if (!m.has(at)) m.set(at, []);
    m.get(at)!.push(f);
  }
  return [...m.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([at, fixtures]) => ({ at, fixtures: fixtures.sort((a, b) => competitionOf(a).name.localeCompare(competitionOf(b).name)) }));
}
/** Index of the first slot after `now` (where the "now" marker goes); -1 when now is outside the day. */
export function nowIndex(slots: Slot[], now: number, day: string): number {
  const s = dayStart(day);
  if (now < s || now >= s + 86_400_000) return -1;
  const i = slots.findIndex((x) => x.at > now);
  return i === -1 ? slots.length : i;
}
/** Position (0..1) of an instant on the day ruler. */
export const rulerPos = (at: number, day: string) => Math.min(1, Math.max(0, (at - dayStart(day)) / 86_400_000));
