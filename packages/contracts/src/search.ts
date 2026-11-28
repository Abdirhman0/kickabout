// Search contracts (§11.5, §13) — owned by the graph workstream.
import { z } from "zod";

export const SEARCH_TYPES = ["fixture", "team", "player", "coach", "league", "country", "moment", "pitch", "am_team"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];
export const SearchTypeSchema = z.enum(SEARCH_TYPES);

/** Palette groups in display order (§11.5). Coaches are shown inside the Players group. */
export const SEARCH_GROUPS = ["live", "teams", "players", "leagues", "countries", "moments", "pitches", "amTeams"] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];
export const GROUP_TYPES: Record<SearchGroup, SearchType[]> = {
  live: ["fixture"],
  teams: ["team"],
  players: ["player", "coach"],
  leagues: ["league"],
  countries: ["country"],
  moments: ["moment"],
  pitches: ["pitch"],
  amTeams: ["am_team"],
};

/** Palette prefix filters (§11.5): `p:` players, `t:` teams, `l:` leagues, `c:` countries, `m:` moments. */
export const PREFIXES: Record<string, SearchType[]> = {
  p: ["player", "coach"],
  t: ["team"],
  l: ["league"],
  c: ["country"],
  m: ["moment"],
};

/** Splits "t: galatasaray" → { types: ["team"], q: "galatasaray" }. Unknown prefixes stay part of the query. */
export function parsePrefix(raw: string): { q: string; types: SearchType[] | null } {
  const m = /^\s*([a-z]):\s*(.*)$/i.exec(raw);
  if (m) {
    const types = PREFIXES[m[1]!.toLowerCase()];
    if (types) return { q: m[2]!.trim(), types };
  }
  return { q: raw.trim(), types: null };
}

/** Meilisearch document in the single `entities` index. `uid` = `${type}_${id}`. */
export const SearchDoc = z.object({
  uid: z.string(),
  id: z.string(),
  type: SearchTypeSchema,
  name: z.string(),
  aliases: z.array(z.string()),
  countryIso2: z.string().nullable(),
  leagueName: z.string().nullable(),
  teamName: z.string().nullable(),
  notability: z.number(),
  isLive: z.boolean(),
  subtitle: z.string().nullable(),
  _geo: z.object({ lat: z.number(), lng: z.number() }).optional(),
});
export type SearchDoc = z.infer<typeof SearchDoc>;

export const SearchQuery = z.object({
  q: z.string().max(120).default(""),
  types: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").map((t) => t.trim()).filter(Boolean) : undefined))
    .pipe(z.array(SearchTypeSchema).optional()),
  limit: z.coerce.number().int().min(1).max(20).default(5),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

export const SearchHit = z.object({
  id: z.string(),
  type: SearchTypeSchema,
  name: z.string(),
  subtitle: z.string().nullable(),
  countryIso2: z.string().nullable(),
  isLive: z.boolean(),
  distanceKm: z.number().nullable(),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const SearchResponse = z.object({
  q: z.string(),
  types: z.array(SearchTypeSchema).nullable(),
  groups: z.array(z.object({ group: z.enum(SEARCH_GROUPS), hits: z.array(SearchHit) })),
  tookMs: z.number(),
});
export type SearchResponse = z.infer<typeof SearchResponse>;
