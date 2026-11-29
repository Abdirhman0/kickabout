import { z } from "zod";

export const FixtureStatus = z.enum([
  "NS", "1H", "HT", "2H", "ET", "BT", "P", "FT", "AET", "PEN", "SUSP", "INT", "PST", "CANC", "ABD", "AWD", "WO", "LIVE",
]);
export type FixtureStatus = z.infer<typeof FixtureStatus>;
export { LIVE_STATUSES, FINISHED_STATUSES } from "./consts.ts";

export const FixtureSourceKind = z.enum(["live", "replay", "historic"]);
export const GeoPrecision = z.enum(["venue", "city", "country"]);

export const TeamRef = z.object({
  id: z.string().uuid(),
  name: z.string(),
  shortName: z.string(), // 3–4 letters
  logoUrl: z.string().nullable(),
  primaryColor: z.string().nullable(),
});
export type TeamRef = z.infer<typeof TeamRef>;

export const LeagueRef = z.object({
  id: z.string().uuid(),
  name: z.string(),
  shortName: z.string().nullable(),
  countryIso2: z.string().nullable(),
  logoUrl: z.string().nullable(),
  tier: z.number().int().nullable(),
});
export type LeagueRef = z.infer<typeof LeagueRef>;

/** v2 Phase C — competition block for grouped match lists (tracked competitions carry a priority; lower = first). */
export const CompetitionRef = z.object({
  id: z.string().uuid(),
  /** tracked-competition key (e.g. "eng.1", "kuw.1"), null for leagues outside the tracked list */
  key: z.string().nullable(),
  name: z.string(),
  shortName: z.string().nullable(),
  country: z.string().nullable(),
  countryIso2: z.string().nullable(),
  logoUrl: z.string().nullable(),
  priority: z.number().int().nullable(),
  kind: z.enum(["league", "cup", "international"]),
});
export type CompetitionRef = z.infer<typeof CompetitionRef>;

/** GET /competitions item (tracked list). `id` is null until the first fixture of the competition was ingested. */
export const CompetitionItem = CompetitionRef.extend({
  id: z.string().uuid().nullable(),
  key: z.string(),
  provider: z.enum(["espn", "thesportsdb"]),
  fixturesToday: z.number().int(),
  liveNow: z.number().int(),
});
export type CompetitionItem = z.infer<typeof CompetitionItem>;

export const FixtureSummary = z.object({
  id: z.string().uuid(),
  source: FixtureSourceKind,
  replayRunId: z.string().uuid().nullable(),
  league: LeagueRef,
  kickoffUtc: z.string(),
  status: FixtureStatus,
  elapsed: z.number().int().nullable(),
  home: TeamRef,
  away: TeamRef,
  homeGoals: z.number().int().nullable(),
  awayGoals: z.number().int().nullable(),
  geo: z.object({ lat: z.number(), lng: z.number(), precision: GeoPrecision }).nullable(),
  venue: z.object({ id: z.string().uuid(), name: z.string(), city: z.string().nullable(), capacity: z.number().nullable(), modelKey: z.string().nullable() }).nullable(),
  lastEvent: z.string().nullable(), // short text, e.g. "67' GOAL Salah"
  seq: z.number().int(),
  updatedAt: z.string(),
  // ── v2 Phase C (additive) ──
  competition: CompetitionRef,
  /** clock label for live matches ("45'+2'", "HT", "FT", "67'"); kick-off is rendered client-side from kickoffUtc */
  minuteLabel: z.string().nullable(),
  /** human status ("First Half", "Full Time", "Postponed") */
  statusLong: z.string(),
  /** data source of the row: "espn" | "thesportsdb" | "apifootball" | "footballdata" | "statsbomb" | null */
  provider: z.string().nullable(),
});
export type FixtureSummary = z.infer<typeof FixtureSummary>;

export const PlayerRef = z.object({ id: z.string().uuid(), name: z.string() });

export const FixtureEvent = z.object({
  id: z.string().uuid(),
  minute: z.number().int(),
  extra: z.number().int().nullable(),
  teamId: z.string().uuid(),
  type: z.enum(["goal", "card", "subst", "var"]),
  detail: z.string(), // "Normal Goal" | "Own Goal" | "Penalty" | "Yellow Card" | "Red Card" | "Substitution 1" ...
  comments: z.string().nullable(),
  player: PlayerRef.nullable(),
  assist: PlayerRef.nullable(),
});
export type FixtureEvent = z.infer<typeof FixtureEvent>;

export const FixtureStat = z.object({ teamId: z.string().uuid(), key: z.string(), valueNum: z.number().nullable(), valueText: z.string().nullable() });
export type FixtureStat = z.infer<typeof FixtureStat>;

export const LineupPlayer = z.object({
  playerId: z.string().uuid().nullable(),
  name: z.string(),
  number: z.number().int().nullable(),
  pos: z.string().nullable(),
  grid: z.string().nullable(), // "x:y"
  starter: z.boolean(),
});
export const Lineup = z.object({
  teamId: z.string().uuid(),
  formation: z.string().nullable(),
  coach: z.object({ id: z.string().uuid().nullable(), name: z.string() }).nullable(),
  players: z.array(LineupPlayer),
});
export type Lineup = z.infer<typeof Lineup>;

export const PulseSample = z.object({
  sampledAt: z.string(),
  minute: z.number().int().nullable(),
  home: z.record(z.string(), z.number()),
  away: z.record(z.string(), z.number()),
});
export const PulseSeries = z.object({
  fixtureId: z.string().uuid(),
  approximate: z.literal(true),
  samples: z.array(PulseSample),
  /** momentum per sample: 3·ΔSoT + 1·ΔshotsOff + 0.5·Δcorners; positive = home */
  momentum: z.array(z.object({ minute: z.number().int().nullable(), value: z.number() })),
  possession: z.object({ home: z.number(), away: z.number() }).nullable(),
});
export type PulseSeries = z.infer<typeof PulseSeries>;

export const H2HGame = z.object({
  id: z.string(),
  dateUtc: z.string(),
  competition: z.string().nullable(),
  homeName: z.string(),
  awayName: z.string(),
  homeLogo: z.string().nullable(),
  awayLogo: z.string().nullable(),
  homeGoals: z.number().int().nullable(),
  awayGoals: z.number().int().nullable(),
});
export type H2HGame = z.infer<typeof H2HGame>;

export const FixtureDetail = FixtureSummary.extend({
  round: z.string().nullable(),
  season: z.number().int(),
  events: z.array(FixtureEvent),
  stats: z.array(FixtureStat),
  lineups: z.array(Lineup),
  pulse: PulseSeries.nullable(),
  simSourceId: z.string().uuid().nullable(), // set when a 2D tracking source is linked
  /** most recent first; null when the provider has none (v2 Phase C) */
  h2h: z.array(H2HGame).nullable(),
});
export type FixtureDetail = z.infer<typeof FixtureDetail>;

/** Payload of ev:goal / rt:fixture goal events. */
export const GoalPayload = z.object({
  fixtureId: z.string().uuid(),
  homeGoals: z.number().int(),
  awayGoals: z.number().int(),
  teamId: z.string().uuid(),
  minute: z.number().int().nullable(),
  scorer: z.string().nullable(),
  assist: z.string().nullable(),
  homeShort: z.string(),
  awayShort: z.string(),
  leagueId: z.string().uuid(),
  homeTeamId: z.string().uuid(),
  awayTeamId: z.string().uuid(),
});
export type GoalPayload = z.infer<typeof GoalPayload>;

export const FollowEntityType = z.enum(["team", "league", "player", "fixture"]);
export const FollowBody = z.object({ entityType: FollowEntityType, entityId: z.string().uuid() });
export type FollowBody = z.infer<typeof FollowBody>;

export const PushSubscribeBody = z.object({
  endpoint: z.string().url(),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
});
export type PushSubscribeBody = z.infer<typeof PushSubscribeBody>;

const flag = z
  .union([z.literal("1"), z.literal("true"), z.literal("0"), z.literal("false")])
  .optional()
  .transform((v) => v === "1" || v === "true");

export const FixturesQuery = z.object({
  /** calendar date in `tz` (default UTC) */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  leagueId: z.string().uuid().optional(),
  /** competition uuid or tracked key ("eng.1"); comma-separated for several */
  competition: z.string().max(400).optional(),
  /** only fixtures of followed teams / leagues / fixtures (requires a session) */
  followed: flag,
  /** IANA time zone for the date window, e.g. "Asia/Kuwait" */
  tz: z.string().max(64).optional(),
  /** replay fixtures are never mixed into default lists; `replay=1` returns ONLY replay fixtures */
  replay: flag,
});
export type FixturesQuery = z.infer<typeof FixturesQuery>;

export const LiveFixturesQuery = z.object({ replay: flag, competition: z.string().max(400).optional() });

/** GET /follows item (label resolved server-side for display). */
export const FollowItem = z.object({
  entityType: FollowEntityType,
  entityId: z.string().uuid(),
  createdAt: z.string(),
  label: z.string().nullable(),
  shortLabel: z.string().nullable(),
});
export type FollowItem = z.infer<typeof FollowItem>;

export const PushUnsubscribeBody = z.object({ endpoint: z.string().url() });

/** Payload of `fixture.updated` (ev:fixture + rt:fixture:{id}); `fixture.summary` on rt:live carries a bare FixtureSummary. */
export type FixtureUpdatedPayload = {
  fixture: FixtureSummary;
  changes: {
    created: boolean;
    score?: { from: [number | null, number | null]; to: [number | null, number | null] };
    status?: { from: string | null; to: string };
    elapsed?: { from: number | null; to: number | null };
  };
  newEvents: FixtureEvent[];
  statsChanged: boolean;
  lineupsChanged: boolean;
};
