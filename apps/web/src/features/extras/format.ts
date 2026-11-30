// Pure formatting for the six Extras modules (unit-tested in format.test.ts). Numbers, temperatures and clocks always
// use Latin digits (DESIGN_PROMPT §9: scores, clocks and figures stay Latin even in Arabic).
import {
  fairTeams, formatMoney, minorToMajor, majorToMinor, type BibColour, type FairPosition, type FairTeamsInput, type FairTeamsResult,
  type GameCostsDTO, type GameItemsDTO, type HeatRisk, type PollDTO, type PrayerTime,
} from "@pw/contracts";
import type { Tone } from "@pw/ui";

/** BCP-47 tag with Latin digits, e.g. ar-KW → ar-KW-u-nu-latn. */
export const latn = (locale: string): string => (locale.includes("-u-") ? locale : `${locale}-u-nu-latn`);

export function formatTemp(c: number): string {
  const n = Math.round(c);
  return `${Object.is(n, -0) ? 0 : n}°`;
}

export function formatClock(iso: string, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(latn(locale), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
}

export function formatDayTime(iso: string, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(latn(locale), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(
    new Date(iso),
  );
}

export function formatNumber(n: number, locale: string, maximumFractionDigits = 0): string {
  return new Intl.NumberFormat(latn(locale), { maximumFractionDigits }).format(n);
}

export const heatTone = (r: HeatRisk): Tone => (r === "danger" ? "danger" : r === "caution" ? "warning" : "success");

// ── Fair teams ──────────────────────────────────────────────────────────────

/** "Ali\nSara, Omar" → unique trimmed names (comma or new line), max 40. */
export function parseNames(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\n,،]+/)) {
    const name = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 40) break;
  }
  return out;
}

export type TeamPlayer = { id: string; name: string; position?: FairPosition; level?: number };
export type TeamSideView = { bib: BibColour; players: TeamPlayer[]; count: number };

/** Runs the shared fairTeams() and maps ids back to names; null below 2 players. */
export function splitSides(players: TeamPlayer[], seed: number): { result: FairTeamsResult; sides: [TeamSideView, TeamSideView] } | null {
  if (players.length < 2) return null;
  const input: FairTeamsInput[] = players.map((p) => ({ id: p.id, position: p.position, level: p.level }));
  const result = fairTeams(input, seed);
  const byId = new Map(players.map((p) => [p.id, p]));
  const view = (i: 0 | 1): TeamSideView => {
    const s = result.sides[i];
    const ps = s.playerIds.map((id) => byId.get(id)!).filter(Boolean);
    return { bib: s.bib, players: ps, count: ps.length };
  };
  return { result, sides: [view(0), view(1)] };
}

export const newSeed = (rnd: () => number = Math.random): number => Math.floor(rnd() * 2 ** 31 - 1) >>> 0;

/** Swatch colours for bibs (real fabric colours, both themes; white/black get a hairline border). */
export const BIB_SWATCH: Record<BibColour, string> = {
  orange: "#E8692E",
  white: "#F7F7F2",
  yellow: "#F2C230",
  blue: "#2E62C9",
  red: "#C9302C",
  black: "#1E2022",
  green: "#2E8B57",
};

// ── Prayer times ────────────────────────────────────────────────────────────

/** The next prayer after `now` (null after Isha). */
export function nextPrayer(times: PrayerTime[], now: number): PrayerTime | null {
  return times.find((p) => Date.parse(p.at) > now) ?? null;
}

/** Minutes from `now` until `iso` (rounded up, never negative). */
export const minutesUntil = (iso: string, now: number): number => Math.max(0, Math.ceil((Date.parse(iso) - now) / 60_000));

/** "1 h 25 min" style pieces → { h, m } for i18n. */
export const splitDuration = (min: number) => ({ h: Math.floor(min / 60), m: min % 60 });

// ── Cost splitter ───────────────────────────────────────────────────────────

export type CostSummary = { paid: number; players: number; pct: number; perPlayer: string | null; total: string | null; collected: string; outstanding: string };

export function costSummary(c: GameCostsDTO, locale: string): CostSummary {
  const cur = c.currency ?? "KWD";
  const fmt = (m: number) => formatMoney(m, cur, latn(locale));
  const paid = c.players.filter((p) => p.paid).length;
  const shares = c.players.map((p) => p.shareMinor).filter((x): x is number => x !== null);
  const perPlayer = !c.configured || shares.length === 0 ? null : fmt(c.mode === "per_player" ? (c.amountMinor ?? 0) : Math.max(...shares));
  const total = c.totalMinor === null ? null : fmt(c.totalMinor);
  const base = c.totalMinor ?? 0;
  const pct = base > 0 ? Math.round((c.collectedMinor / base) * 100) : c.players.length ? Math.round((paid / c.players.length) * 100) : 0;
  return { paid, players: c.players.length, pct: Math.max(0, Math.min(100, pct)), perPlayer, total, collected: fmt(c.collectedMinor), outstanding: fmt(c.outstandingMinor) };
}

/** Text field ↔ minor units ("10.5" KWD → 10500). Returns null for anything that is not a non-negative amount. */
export function parseAmount(text: string, currency: string): number | null {
  const s = text.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const minor = majorToMinor(Number(s), currency);
  return Number.isFinite(minor) && minor >= 0 && minor <= 100_000_000 ? minor : null;
}

export const amountText = (minor: number | null, currency: string): string => (minor === null ? "" : String(minorToMajor(minor, currency)));

// ── Best-day poll ───────────────────────────────────────────────────────────

export type PollBar = { id: string; startsAt: string; votes: number; pct: number; leading: boolean; mine: boolean };

/** Result bars: share of voters per option (multi-select, so shares do not add up to 100). */
export function pollBars(p: PollDTO): PollBar[] {
  const denom = Math.max(p.voterCount, 1);
  return p.options.map((o) => ({
    id: o.id,
    startsAt: o.startsAt,
    votes: o.votes,
    pct: p.voterCount ? Math.round((o.votes / denom) * 100) : 0,
    leading: p.winningOptionId === o.id,
    mine: o.mine,
  }));
}

/** Toggles an option in my current selection (what PUT /vote receives). */
export function toggleVote(p: PollDTO, optionId: string): string[] {
  const mine = p.options.filter((o) => o.mine).map((o) => o.id);
  return mine.includes(optionId) ? mine.filter((x) => x !== optionId) : [...mine, optionId];
}

/** Default poll options: the next `n` days at hh:mm local browser time, future only. */
export function defaultPollOptions(now: Date, n = 3, hh = 19, mm = 0): string[] {
  const out: string[] = [];
  for (let d = 1; out.length < n; d++) {
    const x = new Date(now);
    x.setDate(x.getDate() + d);
    x.setHours(hh, mm, 0, 0);
    out.push(toLocalInput(x));
  }
  return out;
}

/** Date → value for <input type="datetime-local"> (local time, minutes precision). */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ── Who brings what ─────────────────────────────────────────────────────────

export function itemsSummary(d: GameItemsDTO): { claimed: number; total: number; open: number } {
  const claimed = d.items.filter((i) => i.claimedBy).length;
  return { claimed, total: d.items.length, open: d.items.length - claimed };
}

/** Display name of an item: label for custom items, otherwise the translated kind. */
export function itemName(i: { kind: string; label: string | null }, t: (k: string) => string): string {
  return i.kind === "custom" && i.label ? i.label : i.label?.trim() ? i.label : t(`extras:item.${i.kind}`);
}
