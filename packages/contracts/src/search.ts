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
  /** normalizeName(name): stop tokens like "FC"/"S.K." removed, so "barca" → FC Barcelona ranks by notability. */
  nameKey: z.string(),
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

// ── name normalisation (§8.3) — shared by entity matching (graph-builder) and the search index ──
/** Tokens removed during normalisation (already diacritic-free, lowercase). */
export const STOP_TOKENS = new Set(["fc", "cf", "sc", "ac", "afc", "sk", "club", "de", "futbol", "kulubu"]);

const SPECIAL: Record<string, string> = { ı: "i", ß: "ss", ø: "o", æ: "ae", œ: "oe", đ: "d", ł: "l", þ: "th", ð: "d", "&": " and " };

/** lowercase → strip diacritics → drop punctuation → remove stop tokens. "Galatasaray S.K." → "galatasaray". */
export function normalizeName(name: string): string {
  let s = name.toLowerCase();
  s = s.replace(/[ıßøæœđłþð&]/g, (c) => SPECIAL[c] ?? c);
  s = s.normalize("NFD").replace(/\p{M}+/gu, "");
  // "s.k." / "a.ş." style abbreviations collapse to one token before punctuation is removed
  s = s.replace(/\b(\p{L})\.(?=\p{L}\.)/gu, "$1").replace(/\./g, "");
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const tokens = s.split(/\s+/).filter((t) => t && !STOP_TOKENS.has(t));
  return tokens.join(" ");
}

