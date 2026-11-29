// Reference DTOs (teams, players, leagues, countries) — owned by the graph workstream (§8.4, §11.6).
import { z } from "zod";

export const PlayerPosition = z.enum(["GK", "DF", "MF", "FW", "UNK"]);
export type PlayerPosition = z.infer<typeof PlayerPosition>;

export const CountryLite = z.object({ iso2: z.string(), name: z.string() });
export type CountryLite = z.infer<typeof CountryLite>;

export const TeamLite = z.object({
  id: z.string().uuid(),
  name: z.string(),
  shortName: z.string(),
  countryIso2: z.string().nullable(),
  logoUrl: z.string().nullable(),
  notability: z.number().int(),
});
export type TeamLite = z.infer<typeof TeamLite>;

export const LeagueLite = z.object({
  id: z.string().uuid(),
  name: z.string(),
  shortName: z.string().nullable(),
  countryIso2: z.string().nullable(),
  tier: z.number().int().nullable(),
});
export type LeagueLite = z.infer<typeof LeagueLite>;

export const PlayerLite = z.object({
  id: z.string().uuid(),
  name: z.string(),
  position: PlayerPosition,
  nationalityIso2: z.string().nullable(),
  birthDate: z.string().nullable(),
  notability: z.number().int(),
});
export type PlayerLite = z.infer<typeof PlayerLite>;

export const TeamGeo = z.object({ lat: z.number(), lng: z.number(), precision: z.enum(["venue", "city", "country"]) });
export type TeamGeo = z.infer<typeof TeamGeo>;

export const CoachStint = z.object({
  coach: z.object({ id: z.string().uuid(), name: z.string(), nationalityIso2: z.string().nullable() }),
  start: z.number().int().nullable(),
  end: z.number().int().nullable(),
});
export type CoachStint = z.infer<typeof CoachStint>;

export const TeamDetail = TeamLite.extend({
  wikidataQid: z.string().nullable(),
  country: CountryLite.nullable(),
  founded: z.number().int().nullable(),
  league: LeagueLite.nullable(),
  venue: z.object({ id: z.string().uuid(), name: z.string(), city: z.string().nullable(), capacity: z.number().int().nullable() }).nullable(),
  geo: TeamGeo.nullable(),
  primaryColor: z.string().nullable(),
  /** Seasons for which squad data exists (descending). */
  seasons: z.array(z.number().int()),
  coaches: z.array(CoachStint),
  /** When this id is a provider row linked to a Wikidata team, the canonical (Wikidata) team id. */
  canonicalId: z.string().uuid(),
});
export type TeamDetail = z.infer<typeof TeamDetail>;

export const SquadMember = PlayerLite.extend({
  start: z.number().int().nullable(),
  end: z.number().int().nullable(),
  apps: z.number().int().nullable(),
  goals: z.number().int().nullable(),
});
export type SquadMember = z.infer<typeof SquadMember>;

export const SquadResponse = z.object({ teamId: z.string().uuid(), season: z.number().int(), players: z.array(SquadMember) });
export type SquadResponse = z.infer<typeof SquadResponse>;

export const TransferRow = PlayerLite.extend({
  /** For arrivals: the club the player was at in the previous season; for departures: the club in this season. */
  otherTeam: TeamLite.nullable(),
});
export type TransferRow = z.infer<typeof TransferRow>;

export const TransfersResponse = z.object({
  teamId: z.string().uuid(),
  season: z.number().int(),
  previousSeason: z.number().int(),
  arrivals: z.array(TransferRow),
  departures: z.array(TransferRow),
});
export type TransfersResponse = z.infer<typeof TransfersResponse>;

export const CareerStint = z.object({
  team: TeamLite,
  start: z.number().int().nullable(),
  end: z.number().int().nullable(),
  apps: z.number().int().nullable(),
  goals: z.number().int().nullable(),
  source: z.enum(["wikidata", "provider"]),
});
export type CareerStint = z.infer<typeof CareerStint>;

export const PlayerDetail = PlayerLite.extend({
  wikidataQid: z.string().nullable(),
  fullName: z.string(),
  age: z.number().int().nullable(),
  heightCm: z.number().int().nullable(),
  nationality: CountryLite.nullable(),
  currentTeam: TeamLite.nullable(),
  career: z.array(CareerStint),
  /** No free source (§2) — always null, rendered as "— · Premium data". */
  marketValue: z.null(),
});
export type PlayerDetail = z.infer<typeof PlayerDetail>;

export const LeagueDetail = LeagueLite.extend({
  wikidataQid: z.string().nullable(),
  kind: z.enum(["league", "cup", "international"]),
  country: CountryLite.nullable(),
  seasons: z.array(z.number().int()),
  season: z.number().int().nullable(),
  teams: z.array(TeamLite),
});
export type LeagueDetail = z.infer<typeof LeagueDetail>;

export const CountryDetail = CountryLite.extend({
  id: z.string().uuid(),
  wikidataQid: z.string().nullable(),
  centroid: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  leagues: z.array(LeagueLite),
  topTeams: z.array(TeamLite),
  topPlayers: z.array(PlayerLite),
  counts: z.object({ teams: z.number().int(), players: z.number().int() }),
});
export type CountryDetail = z.infer<typeof CountryDetail>;

export const RefSeasonQuery = z.object({ season: z.coerce.number().int().min(1850).max(2100).optional() });
/** Country route param: ISO2 code, or the country uuid (graph nodes carry uuids). */
export const Iso2Param = z.object({ iso2: z.union([z.string().regex(/^[A-Za-z]{2}$/), z.string().uuid()]) });
