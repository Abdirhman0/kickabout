// Discover data layer (PLAN_V2 §4): profiles, featured lists, connect path finder, entity search for pickers.
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ConnectResponse, DiscoverFeatured, DiscoverPlayer, DiscoverTeam, GroupSummary, PersonSearchDTO, PlayedWithDTO, SearchHit, SearchResponse } from "@pw/contracts";
import { ApiError, get, qs } from "../../lib/api.ts";
import { fromHit, nameMatches, type ResultItem, type SearchTab } from "./feed.ts";

/** 4xx answers (not found, bad id) are final; only retry network/server errors. */
const retry = (n: number, e: unknown) => !(e instanceof ApiError && e.status < 500) && n < 2;
import { safeStorage } from "../../lib/storage.ts";

export const discoverKeys = {
  player: (id: string) => ["discover", "player", id] as const,
  team: (id: string, season?: number) => ["discover", "team", id, season ?? null] as const,
  featured: ["discover", "featured"] as const,
  connect: (from: string, to: string, maxHops: number) => ["discover", "connect", from, to, maxHops] as const,
  search: (q: string, types: string) => ["discover", "search", types, q] as const,
};

/** Countries shown first on Discover home (operator: Kuwait, Turkey, UK), then the big leagues. */
export const FEATURED_COUNTRIES = ["KW", "TR", "GB", "ES", "DE", "IT", "FR", "SA"] as const;

export const usePlayerProfile = (id: string) =>
  useQuery({ queryKey: discoverKeys.player(id), queryFn: () => get<DiscoverPlayer>(`/discover/players/${id}`), staleTime: 5 * 60_000, retry });

export const useTeamProfile = (id: string, season?: number) =>
  useQuery({
    queryKey: discoverKeys.team(id, season),
    queryFn: () => get<DiscoverTeam>(`/discover/teams/${id}${qs({ season })}`),
    staleTime: 5 * 60_000,
    retry,
    // keep the old season on screen while the next one loads — but never another club's data
    placeholderData: (prev) => (prev && prev.id === id ? prev : undefined),
  });

export const useFeatured = () =>
  useQuery({
    queryKey: discoverKeys.featured,
    queryFn: () => get<DiscoverFeatured>(`/discover/featured${qs({ countries: FEATURED_COUNTRIES.join(","), limit: 6 })}`),
    staleTime: 10 * 60_000,
  });

export const useConnect = (from: string | undefined, to: string | undefined, maxHops = 6) =>
  useQuery({
    queryKey: discoverKeys.connect(from ?? "", to ?? "", maxHops),
    queryFn: () => get<ConnectResponse>(`/discover/connect${qs({ from, to, maxHops, alternatives: 2 })}`),
    enabled: !!from && !!to,
    staleTime: 10 * 60_000,
    retry,
  });

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export type EntityKind = "player" | "team";

/** Debounced `/search?types=…` for the Discover pickers; players first, then clubs. Coaches are left out (no career graph). */
export function useEntitySearch(text: string, kinds: EntityKind[]) {
  const q = useDebounced(text.trim(), 140);
  const types = kinds.join(",");
  const res = useQuery({
    queryKey: discoverKeys.search(q, types),
    queryFn: () => fetchSearch(q, types),
    enabled: q.length >= 2,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  return { ...res, q, settled: q === text.trim() };
}

async function fetchSearch(q: string, types: string): Promise<SearchHit[]> {
  const r = await get<SearchResponse>(`/search${qs({ q, types, limit: 6 })}`);
  const players = r.groups.find((g) => g.group === "players")?.hits.filter((h) => h.type === "player") ?? [];
  const teams = r.groups.find((g) => g.group === "teams")?.hits ?? [];
  return [...players, ...teams];
}

// ── Discover feed / full-screen search ───────────────────────────────────────
/** People the signed-in viewer played with in their recent finished games. */
export const usePlayedWith = (enabled: boolean) =>
  useQuery({ queryKey: ["discover", "played-with"], queryFn: () => get<PlayedWithDTO[]>(`/discover/played-with${qs({ limit: 12 })}`), enabled, staleTime: 60_000, retry });

/** Play people by name (only those the viewer already plays with or who are open to games — see /people/search). */
export function usePeopleResults(text: string, enabled: boolean) {
  const q = useDebounced(text.trim(), 160);
  return useQuery({
    queryKey: ["discover", "people-search", q],
    queryFn: async (): Promise<ResultItem[]> =>
      (await get<PersonSearchDTO[]>(`/people/search${qs({ q: q.slice(0, 40), limit: 6 })}`)).map((p) => ({ kind: "person", id: p.userId, name: p.displayName, sub: p.areaLabel, iso2: null })),
    enabled: enabled && q.length >= 2,
    staleTime: 30_000,
    retry: false,
  });
}

const TAB_TYPES: Record<Exclude<SearchTab, "groups">, string> = { people: "player", clubs: "team,am_team", leagues: "league" };

/** Pro football + Play teams from Meilisearch for one search tab (groups are searched in the Play API). */
export function useTabSearch(text: string, tab: SearchTab) {
  const q = useDebounced(text.trim(), 160);
  const types = tab === "groups" ? "" : TAB_TYPES[tab];
  const res = useQuery({
    queryKey: ["discover", "tab-search", types, q],
    queryFn: async () => {
      const r = await get<SearchResponse>(`/search${qs({ q, types, limit: 8 })}`);
      return r.groups.flatMap((g) => g.hits).map(fromHit).filter((x): x is ResultItem => !!x);
    },
    enabled: !!types && q.length >= 2,
    staleTime: 60_000,
    retry: false,
  });
  return { ...res, q, settled: q === text.trim() };
}

/** Groups by name: the viewer's own groups plus public groups near their area (signed-in only). */
export function useGroupSearch(text: string, enabled: boolean, area: { lat: number; lng: number } | null) {
  const q = useDebounced(text.trim(), 160);
  const res = useQuery({
    queryKey: ["discover", "group-search", q, area?.lat ?? null, area?.lng ?? null],
    queryFn: async (): Promise<ResultItem[]> => {
      const [mine, near] = await Promise.all([
        get<GroupSummary[]>("/groups/mine"),
        area ? get<GroupSummary[]>(`/groups/nearby${qs({ lat: area.lat, lng: area.lng, radiusKm: 50, q: q.slice(0, 60) })}`) : Promise.resolve([] as GroupSummary[]),
      ]);
      const seen = new Set<string>();
      return [...mine.filter((g) => nameMatches(g.name, q)), ...near]
        .filter((g) => (seen.has(g.id) ? false : (seen.add(g.id), true)))
        .slice(0, 10)
        .map((g) => ({ kind: "group", id: g.id, name: g.name, sub: g.homeLabel, iso2: null, seed: g.crestSeed }));
    },
    enabled: enabled && q.length >= 2,
    staleTime: 30_000,
    retry: false,
  });
  return { ...res, q, settled: q === text.trim() };
}

// ── recent searches (per device) ─────────────────────────────────────────────
export type RecentEntity = { type: EntityKind; id: string; name: string; countryIso2: string | null };
const RECENT_KEY = "pw.discover.recent";
const RECENT_MAX = 6;

export function readRecent(): RecentEntity[] {
  try {
    const v = JSON.parse(safeStorage.get(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as RecentEntity[]).filter((r) => r && (r.type === "player" || r.type === "team") && typeof r.id === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(e: RecentEntity): RecentEntity[] {
  const next = [e, ...readRecent().filter((r) => r.id !== e.id)].slice(0, RECENT_MAX);
  safeStorage.set(RECENT_KEY, JSON.stringify(next));
  return next;
}

export function clearRecent(): void {
  safeStorage.remove(RECENT_KEY);
}

// ── formatting ───────────────────────────────────────────────────────────────
/** "2024/25" for a season named by its starting year. */
export const seasonLabel = (s: number) => `${s}/${String((s + 1) % 100).padStart(2, "0")}`;

/** Wikidata look-alike letters (Greek Α in "Αrda Güler") folded to Latin for display. */
const LOOKALIKE: Record<string, string> = { "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H", "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Υ": "Y", "Χ": "X" };
export function displayName(name: string): string {
  // only fold when the name is otherwise Latin (a Greek player's name stays Greek)
  if (!/[A-Za-z]/.test(name) || /[α-ωά-ώ]/.test(name)) return name;
  return name.replace(/[ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ]/g, (c) => LOOKALIKE[c] ?? c);
}
