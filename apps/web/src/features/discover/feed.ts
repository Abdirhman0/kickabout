// Discover feed + full-screen search: pure helpers (URL state, result routing, recent searches, league matching).
import type { LeagueData } from "@pw/league";
import type { SearchHit } from "@pw/contracts";

// ── URL state of /discover/search ────────────────────────────────────────────
export const SEARCH_TABS = ["people", "clubs", "leagues", "groups"] as const;
export type SearchTab = (typeof SEARCH_TABS)[number];
export type DiscoverSearchParams = { q?: string; tab?: SearchTab };

/** `?q=&tab=` parser: unknown tabs and empty/oversized queries are dropped, never thrown. */
export function parseDiscoverSearch(s: Record<string, unknown>): DiscoverSearchParams {
  const out: DiscoverSearchParams = {};
  const q = typeof s.q === "string" ? s.q.slice(0, 120) : typeof s.q === "number" ? String(s.q) : "";
  if (q.trim()) out.q = q;
  if (typeof s.tab === "string" && (SEARCH_TABS as readonly string[]).includes(s.tab) && s.tab !== "people") out.tab = s.tab as SearchTab;
  return out;
}

// ── results ──────────────────────────────────────────────────────────────────
/**
 * One row in the search page. `player`/`team`/`league` are pro football (Wikidata, via Meilisearch);
 * `amTeam` a Play team; `person` a Play user; `group` a casual group; `lg*` the amateur league.
 */
export type ResultKind = "player" | "team" | "league" | "amTeam" | "person" | "group" | "lgPlayer" | "lgTeam" | "lgLeague";
export type ResultItem = { kind: ResultKind; id: string; name: string; sub: string | null; iso2: string | null; seed?: number };

export const TAB_KINDS: Record<SearchTab, ResultKind[]> = {
  people: ["lgPlayer", "person", "player"],
  clubs: ["lgTeam", "amTeam", "team"],
  leagues: ["lgLeague", "league"],
  groups: ["group"],
};

/** Where a result opens (route + params), for both <Link> and navigate(). */
export function hrefOf(r: Pick<ResultItem, "kind" | "id">): { to: string; params?: Record<string, string> } {
  switch (r.kind) {
    case "player":
      return { to: "/discover/player/$id", params: { id: r.id } };
    case "team":
      return { to: "/discover/team/$id", params: { id: r.id } };
    case "league":
      return { to: "/league/$id", params: { id: r.id } };
    case "amTeam":
      return { to: "/play/teams/$id", params: { id: r.id } };
    case "person":
      return { to: "/play/players/$id", params: { id: r.id } };
    case "group":
      return { to: "/play/groups/$id", params: { id: r.id } };
    case "lgPlayer":
      return { to: "/play/league/players/$id", params: { id: r.id } };
    case "lgTeam":
    case "lgLeague":
      return { to: "/play/league" };
  }
}

/** Meilisearch hit → row (coaches and other types are not part of the Discover tabs). */
export function fromHit(h: SearchHit): ResultItem | null {
  const kind: ResultKind | null = h.type === "player" ? "player" : h.type === "team" ? "team" : h.type === "league" ? "league" : h.type === "am_team" ? "amTeam" : null;
  return kind ? { kind, id: h.id, name: h.name, sub: h.subtitle, iso2: h.countryIso2 } : null;
}

/** Case- and accent-insensitive key ("Güler" ~ "guler", "İstanbul" ~ "istanbul"). */
export function foldKey(s: string): string {
  return s
    .toLocaleLowerCase("en")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .trim();
}

/** Every word of the query starts a word of the name (or the name contains the whole query). */
export function nameMatches(name: string, q: string): boolean {
  const n = foldKey(name);
  const k = foldKey(q);
  if (!k) return false;
  if (n.includes(k)) return true;
  const words = n.split(/[\s.'’-]+/);
  return k.split(/\s+/).every((part) => words.some((w) => w.startsWith(part)));
}

/** The amateur league (bundled data) searched locally for a tab. */
export function leagueResults(d: LeagueData, q: string, tab: SearchTab, leagueName: string, limit = 5): ResultItem[] {
  if (foldKey(q).length < 2) return [];
  const team = (id: string) => d.teams.find((t) => t.id === id);
  switch (tab) {
    case "people":
      return d.players
        .filter((p) => nameMatches(p.name, q))
        .slice(0, limit)
        .map((p) => ({ kind: "lgPlayer", id: p.id, name: p.name, sub: team(p.teamId)?.name ?? null, iso2: null }));
    case "clubs":
      return d.teams.filter((t) => nameMatches(t.name, q) || foldKey(t.shortName) === foldKey(q)).slice(0, limit).map((t) => ({ kind: "lgTeam", id: t.id, name: t.name, sub: leagueName, iso2: null }));
    case "leagues":
      return [d.league.name, d.league.nameTr, d.league.nameAr].some((n) => n && nameMatches(n, q)) ? [{ kind: "lgLeague", id: d.league.id, name: leagueName, sub: null, iso2: null }] : [];
    case "groups":
      return [];
  }
}

// ── recent searches (per device; every storage access is guarded) ────────────
const RECENT_KEY = "pw.discover.searchRecent";
export const RECENT_MAX = 8;
const KINDS = new Set<ResultKind>(["player", "team", "league", "amTeam", "person", "group", "lgPlayer", "lgTeam", "lgLeague"]);

function isItem(v: unknown): v is ResultItem {
  const r = v as ResultItem;
  return !!r && typeof r === "object" && KINDS.has(r.kind) && typeof r.id === "string" && typeof r.name === "string";
}

export function readSearchRecent(): ResultItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter(isItem).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushSearchRecent(r: ResultItem): ResultItem[] {
  const item: ResultItem = { kind: r.kind, id: r.id, name: r.name, sub: r.sub ?? null, iso2: r.iso2 ?? null, ...(r.seed !== undefined ? { seed: r.seed } : {}) };
  const next = [item, ...readSearchRecent().filter((x) => !(x.kind === r.kind && x.id === r.id))].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode / blocked storage: recents just aren't kept */
  }
  return next;
}

export function clearSearchRecent(): void {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    /* ignore */
  }
}
