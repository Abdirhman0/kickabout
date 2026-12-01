// Discover contracts (PLAN_V2 §4) — profiles, featured lists and "How are they connected?".
// Built on the Wikidata reference tables; replaces the world-graph Explore page.
import { z } from "zod";
import {
  CoachStint,
  CountryLite,
  LeagueLite,
  PlayerLite,
  PlayerPosition,
  SquadMember,
  TeamLite,
  TransferRow,
} from "./reference.ts";

/** "2014–2021", "2023–" (still there), "2015" (single season), null when undated. */
export const YearsLabel = z.string().nullable();

// ── Player profile ───────────────────────────────────────────────────────────
export const DiscoverCareerStint = z.object({
  team: TeamLite,
  start: z.number().int().nullable(),
  /** Calendar year the stint ended (Wikidata P582 or inferred, DECISIONS G6); null = open / current or unknown. */
  end: z.number().int().nullable(),
  years: YearsLabel,
  current: z.boolean(),
  apps: z.number().int().nullable(),
  goals: z.number().int().nullable(),
  source: z.enum(["wikidata", "provider"]),
});
export type DiscoverCareerStint = z.infer<typeof DiscoverCareerStint>;

export const DiscoverPlayer = PlayerLite.extend({
  wikidataQid: z.string().nullable(),
  fullName: z.string(),
  age: z.number().int().nullable(),
  heightCm: z.number().int().nullable(),
  nationality: CountryLite.nullable(),
  currentTeam: TeamLite.nullable(),
  /** Dated stints oldest → newest, undated stints last. */
  career: z.array(DiscoverCareerStint),
  totals: z.object({
    clubs: z.number().int(),
    apps: z.number().int().nullable(),
    goals: z.number().int().nullable(),
  }),
});
export type DiscoverPlayer = z.infer<typeof DiscoverPlayer>;

// ── Team profile ─────────────────────────────────────────────────────────────
export const SquadByPosition = z.object({
  GK: z.array(SquadMember),
  DF: z.array(SquadMember),
  MF: z.array(SquadMember),
  FW: z.array(SquadMember),
  UNK: z.array(SquadMember),
});
export type SquadByPosition = z.infer<typeof SquadByPosition>;

export const DiscoverCoachStint = CoachStint.extend({ years: YearsLabel, current: z.boolean() });
export type DiscoverCoachStint = z.infer<typeof DiscoverCoachStint>;

export const DiscoverTeam = TeamLite.extend({
  /** Requested id may be a provider team; canonicalId is the Wikidata team all data comes from. */
  canonicalId: z.string().uuid(),
  wikidataQid: z.string().nullable(),
  country: CountryLite.nullable(),
  founded: z.number().int().nullable(),
  league: LeagueLite.nullable(),
  venue: z
    .object({
      id: z.string().uuid(),
      name: z.string(),
      city: z.string().nullable(),
      capacity: z.number().int().nullable(),
    })
    .nullable(),
  primaryColor: z.string().nullable(),
  /** Seasons with squad data, newest first. Season = starting year (2026 = 2026/27). */
  seasons: z.array(z.number().int()),
  /** Season shown (query `season` or the newest with data); null when the club has no dated squad data. */
  season: z.number().int().nullable(),
  squad: SquadByPosition,
  squadSize: z.number().int(),
  previousSeason: z.number().int().nullable(),
  arrivals: z.array(TransferRow),
  departures: z.array(TransferRow),
  coaches: z.array(DiscoverCoachStint),
});
export type DiscoverTeam = z.infer<typeof DiscoverTeam>;

export const DiscoverTeamQuery = z.object({ season: z.coerce.number().int().min(1850).max(2100).optional() });

// ── Featured (empty-search states) ───────────────────────────────────────────
export const FeaturedPlayer = PlayerLite.extend({ currentTeam: TeamLite.nullable() });
export type FeaturedPlayer = z.infer<typeof FeaturedPlayer>;

export const FeaturedCountry = z.object({
  country: CountryLite,
  teams: z.array(TeamLite),
  players: z.array(FeaturedPlayer),
});
export type FeaturedCountry = z.infer<typeof FeaturedCountry>;

export const ConnectEndpointRef = z.object({
  type: z.enum(["player", "club"]),
  id: z.string().uuid(),
  name: z.string(),
  logoUrl: z.string().nullable(),
});
export type ConnectEndpointRef = z.infer<typeof ConnectEndpointRef>;

export const DiscoverFeatured = z.object({
  generatedAt: z.string(),
  /** Most notable players with a current club + most notable clubs, all countries. */
  players: z.array(FeaturedPlayer),
  teams: z.array(TeamLite),
  countries: z.array(FeaturedCountry),
  /** Ready-made "How are they connected?" pairs (only pairs whose players exist in the data). */
  pairs: z.array(z.object({ from: ConnectEndpointRef, to: ConnectEndpointRef })),
});
export type DiscoverFeatured = z.infer<typeof DiscoverFeatured>;

export const DiscoverFeaturedQuery = z.object({
  /** Comma-separated ISO2 list; default KW,TR,GB,ES,DE,IT,FR,NL,PT,SA. */
  countries: z
    .string()
    .regex(/^[A-Za-z]{2}(,[A-Za-z]{2})*$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(24).default(8),
});

// ── How are they connected? ──────────────────────────────────────────────────
export const ConnectPlayerNode = z.object({
  type: z.literal("player"),
  id: z.string().uuid(),
  name: z.string(),
  position: PlayerPosition,
  nationalityIso2: z.string().nullable(),
  notability: z.number().int(),
});
export const ConnectClubNode = z.object({
  type: z.literal("club"),
  id: z.string().uuid(),
  name: z.string(),
  shortName: z.string(),
  countryIso2: z.string().nullable(),
  logoUrl: z.string().nullable(),
  /** Seasons the two neighbouring players were there together ("2014–2016"); for a club endpoint the adjacent player's years there. */
  years: YearsLabel,
  yearFrom: z.number().int().nullable(),
  /** Calendar year the shared spell ended; null = still together / still there. */
  yearTo: z.number().int().nullable(),
});
export const ConnectNode = z.discriminatedUnion("type", [ConnectPlayerNode, ConnectClubNode]);
export type ConnectNode = z.infer<typeof ConnectNode>;
export type ConnectPlayerNode = z.infer<typeof ConnectPlayerNode>;
export type ConnectClubNode = z.infer<typeof ConnectClubNode>;

export const ConnectPath = z.object({
  /** Number of "same club at the same time" links (a club endpoint counts as one link to its players). */
  hops: z.number().int(),
  /** Alternating player / club nodes, from → to. */
  nodes: z.array(ConnectNode),
});
export type ConnectPath = z.infer<typeof ConnectPath>;

export const ConnectResponse = z.object({
  from: ConnectNode,
  to: ConnectNode,
  found: z.boolean(),
  hops: z.number().int().nullable(),
  path: ConnectPath.nullable(),
  /** Up to 2 other shortest paths (same hop count, different intermediates). */
  alternatives: z.array(ConnectPath),
  maxHops: z.number().int(),
  /** Minimum notability (Wikidata sitelinks) of intermediate players used for the result. */
  notabilityFloor: z.number().int().nullable(),
  /** Why nothing was found: endpoints have no dated career, or no chain within maxHops. */
  reason: z.enum(["same_entity", "no_career_data", "no_path_within_max_hops"]).nullable(),
  tookMs: z.number(),
});
export type ConnectResponse = z.infer<typeof ConnectResponse>;

export const ConnectQuery = z.object({
  from: z.string().uuid(),
  to: z.string().uuid(),
  maxHops: z.coerce.number().int().min(1).max(8).default(6),
  alternatives: z.coerce.number().int().min(0).max(2).default(2),
});

// ── Discover feed: "People you played with" ─────────────────────────────────
export const PlayedWithQuery = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(12),
});

/** A person the viewer played with (both "in") in one of their recent finished games, most recent first. */
export type PlayedWithDTO = {
  userId: string;
  displayName: string;
  avatarSeed: number;
  areaLabel: string | null;
  /** Finished games played together, within the viewer's recent games. */
  gamesTogether: number;
  /** Kick-off of the latest game played together (ISO). */
  lastPlayedAt: string;
};
