// Pure transforms: cached SPARQL rows → normalised records ready to upsert.
import { normalizeName } from "./match.ts";
import { parsePoint, parseYear } from "./countries.ts";
import type { Row } from "./sparql.ts";

export const now = new Date();
/** Season convention = starting calendar year (API-Football style): Jul–Dec → this year, Jan–Jun → last year. */
export const CURRENT_SEASON = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
export const FIRST_SEASON = 1990;
/** An open-ended last stint older than this many years is considered finished (Wikidata lacks the end date). */
export const STALE_OPEN_STINT_YEARS = 8;

const pickLabel = (r: Row) => r.label ?? r.mul ?? r.labelTr ?? null;

export function shortNameFor(name: string, shorts: string[] = []): string {
  const s = shorts.map((x) => x.replace(/[^\p{L}\p{N}]/gu, "")).find((x) => x.length >= 2 && x.length <= 4);
  if (s) return s.toUpperCase();
  const toks = normalizeName(name).split(" ").filter(Boolean);
  if (!toks.length) return (name.replace(/[^\p{L}]/gu, "").slice(0, 3) || "UNK").toUpperCase();
  if (toks.length >= 2) {
    const ini = toks.slice(0, 3).map((t) => t[0]).join("");
    if (ini.length >= 2) return ini.toUpperCase();
  }
  return toks[0]!.slice(0, 3).toUpperCase();
}

export interface LeagueRec { qid: string; name: string; shortName: string | null; countryQid: string; tier: number | null; sitelinks: number }
export function leaguesFrom(rows: Row[]): LeagueRec[] {
  const m = new Map<string, LeagueRec>();
  for (const r of rows) {
    const qid = r.league!;
    const name = pickLabel(r);
    if (!name || /^Q\d+$/.test(name)) continue;
    const tier = r.tier ? Number.parseInt(r.tier, 10) : null;
    const prev = m.get(qid);
    if (prev) {
      if (tier !== null && (prev.tier === null || tier < prev.tier)) prev.tier = tier;
      continue;
    }
    m.set(qid, {
      qid,
      name,
      shortName: r.short && r.short.length <= 12 ? r.short : null,
      countryQid: r.country!,
      tier: Number.isFinite(tier) ? tier : null,
      sitelinks: Number(r.sitelinks ?? 0),
    });
  }
  return [...m.values()];
}

export interface ClubRec {
  qid: string;
  name: string;
  nameTr: string | null;
  shortName: string;
  aliases: string[];
  founded: number | null;
  sitelinks: number;
  leagues: Array<{ qid: string; start: number | null; end: number | null }>;
}

export function clubsFrom(rows: Row[]): ClubRec[] {
  const m = new Map<string, ClubRec & { shorts: Set<string>; aliasSet: Set<string>; leagueKeys: Set<string> }>();
  for (const r of rows) {
    const qid = r.club!;
    let c = m.get(qid);
    if (!c) {
      const name = pickLabel(r);
      if (!name || /^Q\d+$/.test(name)) continue;
      c = {
        qid, name, nameTr: r.labelTr ?? null, shortName: "", aliases: [], founded: parseYear(r.founded), sitelinks: Number(r.sitelinks ?? 0),
        leagues: [], shorts: new Set(), aliasSet: new Set(), leagueKeys: new Set(),
      };
      m.set(qid, c);
    }
    if (r.short) c.shorts.add(r.short);
    if (r.alias) c.aliasSet.add(r.alias);
    if (r.labelTr && r.labelTr !== c.name) c.aliasSet.add(r.labelTr);
    if (r.mul && r.mul !== c.name) c.aliasSet.add(r.mul);
    const fy = parseYear(r.founded);
    if (fy && (!c.founded || fy < c.founded)) c.founded = fy;
    if (r.league) {
      const l = { qid: r.league, start: parseYear(r.lstart), end: parseYear(r.lend) };
      const k = `${l.qid}|${l.start}|${l.end}`;
      if (!c.leagueKeys.has(k)) {
        c.leagueKeys.add(k);
        c.leagues.push(l);
      }
    }
  }
  return [...m.values()].map(({ shorts, aliasSet, leagueKeys: _k, ...c }) => ({
    ...c,
    shortName: shortNameFor(c.name, [...shorts]),
    aliases: [...aliasSet].filter((a) => a.length <= 80).slice(0, 12),
  }));
}

/** Seasons a club played in a league: qualifier range clipped to [FIRST_SEASON, CURRENT]; no qualifiers → current season. */
export function leagueSeasons(l: { start: number | null; end: number | null }): number[] {
  if (l.start === null && l.end === null) return [CURRENT_SEASON];
  const from = Math.max(l.start ?? l.end ?? CURRENT_SEASON, FIRST_SEASON);
  const to = Math.min(l.end ?? CURRENT_SEASON, CURRENT_SEASON);
  const out: number[] = [];
  for (let y = from; y <= to; y++) out.push(y);
  return out;
}

export interface VenueRec { qid: string; name: string; city: string | null; capacity: number | null; lon: number | null; lat: number | null }
export interface ClubGeo { clubQid: string; venue: VenueRec | null; city: { qid: string; name: string; lon: number; lat: number } | null }

export function venuesFrom(rows: Row[]): Map<string, ClubGeo> {
  const venues = new Map<string, VenueRec>();
  const byClub = new Map<string, { venues: Set<string>; city: ClubGeo["city"] }>();
  for (const r of rows) {
    const club = r.club!;
    const e = byClub.get(club) ?? { venues: new Set<string>(), city: null };
    byClub.set(club, e);
    if (r.venue) {
      const p = parsePoint(r.venueCoord);
      const cap = r.capacity ? Math.round(Number(r.capacity)) : null;
      const prev = venues.get(r.venue);
      const name = r.venueLabel ?? prev?.name ?? null;
      if (name && !/^Q\d+$/.test(name)) {
        venues.set(r.venue, {
          qid: r.venue,
          name,
          city: prev?.city ?? r.venueCityLabel ?? null,
          capacity: Math.max(prev?.capacity ?? 0, cap && cap > 0 && cap < 250000 ? cap : 0) || null,
          lon: prev?.lon ?? p?.lon ?? null,
          lat: prev?.lat ?? p?.lat ?? null,
        });
        e.venues.add(r.venue);
      }
    }
    if (r.city && !e.city) {
      const p = parsePoint(r.cityCoord);
      if (p && r.cityLabel) e.city = { qid: r.city, name: r.cityLabel, lon: p.lon, lat: p.lat };
    }
  }
  const out = new Map<string, ClubGeo>();
  for (const [club, e] of byClub) {
    // prefer a venue with coordinates, then the largest
    const vs = [...e.venues].map((q) => venues.get(q)!).sort((a, b) => Number(b.lat !== null) - Number(a.lat !== null) || (b.capacity ?? 0) - (a.capacity ?? 0));
    out.set(club, { clubQid: club, venue: vs[0] ?? null, city: e.city });
  }
  return out;
}

export interface StintRec { playerQid: string; clubQid: string; start: number | null; end: number | null; apps: number | null; goals: number | null; endInferred: boolean }
export interface PlayerCore { qid: string; name: string; sitelinks: number }

const int = (v: string | undefined) => {
  if (v === undefined) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n < 10000 ? n : null;
};

/** Career rows → deduplicated stints per player with inferred end years (see STALE_OPEN_STINT_YEARS). */
export function stintsFrom(rows: Row[]): { players: Map<string, PlayerCore>; stints: Map<string, StintRec[]> } {
  const players = new Map<string, PlayerCore>();
  const raw = new Map<string, Map<string, StintRec>>();
  for (const r of rows) {
    const pq = r.player!;
    const name = r.label ?? r.mul;
    if (!name || /^Q\d+$/.test(name)) continue;
    if (!players.has(pq)) players.set(pq, { qid: pq, name, sitelinks: Number(r.sitelinks ?? 0) });
    const s: StintRec = { playerQid: pq, clubQid: r.club!, start: parseYear(r.start), end: parseYear(r.end), apps: int(r.apps), goals: int(r.goals), endInferred: false };
    const k = `${s.clubQid}|${s.start}|${s.end}`;
    const m = raw.get(pq) ?? new Map<string, StintRec>();
    raw.set(pq, m);
    const prev = m.get(k);
    if (!prev) m.set(k, s);
    else {
      prev.apps = prev.apps ?? s.apps;
      prev.goals = prev.goals ?? s.goals;
    }
  }
  const stints = new Map<string, StintRec[]>();
  for (const [pq, m] of raw) stints.set(pq, inferEnds([...m.values()]));
  return { players, stints };
}

/** Open stints end where the next stint starts; a stale open last stint ends after one season. */
export function inferEnds(list: StintRec[]): StintRec[] {
  const sorted = [...list].sort((a, b) => (a.start ?? 9999) - (b.start ?? 9999) || (a.end ?? 9999) - (b.end ?? 9999));
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i]!;
    if (s.start === null || s.end !== null) continue;
    const next = sorted.slice(i + 1).find((n) => n.start !== null && n.start > s.start!);
    if (next) {
      s.end = next.start;
      s.endInferred = true;
    } else if (s.start < CURRENT_SEASON - STALE_OPEN_STINT_YEARS) {
      s.end = s.start + 1;
      s.endInferred = true;
    }
  }
  return sorted;
}

/** The club a player currently plays for: an open stint (end null) that is not stale. */
export function currentClub(stints: StintRec[]): string | null {
  const open = stints.filter((s) => s.end === null && s.start !== null).sort((a, b) => b.start! - a.start!);
  return open[0]?.clubQid ?? null;
}

export type Position = "GK" | "DF" | "MF" | "FW" | "UNK";
export function mapPosition(label: string | undefined): Position {
  if (!label) return "UNK";
  const l = label.toLowerCase();
  if (l.includes("goalkeeper")) return "GK";
  if (/(back|defender|sweeper|libero|stopper)/.test(l)) return "DF";
  if (/(midfield|half|playmaker|regista|mezzala)/.test(l)) return "MF";
  if (/(forward|striker|wing|attack|centre-forward|inside)/.test(l)) return "FW";
  return "UNK";
}

export interface PlayerDetail { birth: string | null; heightCm: number | null; position: Position; countryQid: string | null }
export function playerDetailsFrom(rows: Row[]): Map<string, PlayerDetail> {
  const m = new Map<string, PlayerDetail & { sport: string | null; citizen: string | null }>();
  const prio: Record<Position, number> = { GK: 4, DF: 3, MF: 2, FW: 1, UNK: 0 };
  for (const r of rows) {
    if (!r.player) continue;
    const d = m.get(r.player) ?? { birth: null, heightCm: null, position: "UNK" as Position, countryQid: null, sport: null, citizen: null };
    m.set(r.player, d);
    if (r.birth && !d.birth && /^\d{4}-\d{2}-\d{2}/.test(r.birth)) {
      const b = r.birth.slice(0, 10);
      const y = Number(b.slice(0, 4));
      if (y > 1850 && y < 2020 && !b.endsWith("-00-00")) d.birth = b.replace(/-00$/, "-01");
    }
    if (r.heightM && !d.heightCm) {
      const cm = Math.round(Number(r.heightM) * 100);
      if (cm >= 140 && cm <= 220) d.heightCm = cm;
    }
    const pos = mapPosition(r.posLabel);
    // several positions → deterministic pick by priority (GK > DF > MF > FW), independent of row order
    if (prio[pos] > prio[d.position]) d.position = pos;
    if (r.sportCountry && !d.sport) d.sport = r.sportCountry;
    if (r.citizen && !d.citizen) d.citizen = r.citizen;
  }
  const out = new Map<string, PlayerDetail>();
  for (const [q, d] of m) out.set(q, { birth: d.birth, heightCm: d.heightCm, position: d.position, countryQid: d.sport ?? d.citizen });
  return out;
}

export interface CoachStint { coachQid: string; clubQid: string; start: number | null; end: number | null }
export function coachesFrom(rows: Row[]): { coaches: Map<string, { qid: string; name: string; natQid: string | null; sitelinks: number }>; stints: CoachStint[] } {
  const coaches = new Map<string, { qid: string; name: string; natQid: string | null; sitelinks: number }>();
  const seen = new Set<string>();
  const stints: CoachStint[] = [];
  for (const r of rows) {
    const name = r.label ?? r.mul;
    if (!r.coach || !name || /^Q\d+$/.test(name)) continue;
    if (!coaches.has(r.coach)) coaches.set(r.coach, { qid: r.coach, name, natQid: r.nat ?? null, sitelinks: Number(r.sitelinks ?? 0) });
    const s = { coachQid: r.coach, clubQid: r.club!, start: parseYear(r.start), end: parseYear(r.end) };
    const k = `${s.coachQid}|${s.clubQid}|${s.start}|${s.end}`;
    if (!seen.has(k)) {
      seen.add(k);
      stints.push(s);
    }
  }
  return { coaches, stints };
}
