// v2 Phase B — pickup games (docs/PLAN_V2.md §2, docs/API_GROUPS_GAMES.md).
import { z } from "zod";
import { LatLng } from "./auth.ts";
import { PositionHint, type FieldRef, type PitchRef } from "./play.ts";
import { PlayVisibility, type GroupRef, type UserRef } from "./groups.ts";
import type { PersonSocialDTO } from "./social.ts";

const uuid = z.string().uuid();
const isoDateTime = z.string().datetime({ offset: true });
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const queryBool = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((v) => v === true || v === "true" || v === "1");

export const GameFormat = z.enum(["F5", "F6", "F7", "F8", "F11", "any"]);
export type GameFormat = z.infer<typeof GameFormat>;
export const GameLevel = z.enum(["casual", "mixed", "competitive"]);
export type GameLevel = z.infer<typeof GameLevel>;
export const GameType = z.enum(["internal", "vs_group", "open"]);
export type GameType = z.infer<typeof GameType>;
export const GameStatus = z.enum(["scheduled", "full", "cancelled", "done"]);
export type GameStatus = z.infer<typeof GameStatus>;
export const GamePlayerStatus = z.enum(["in", "waitlist", "requested", "invited", "declined", "left", "removed"]);
export type GamePlayerStatus = z.infer<typeof GamePlayerStatus>;
export const GameSide = z.enum(["A", "B"]);
export type GameSide = z.infer<typeof GameSide>;

/** Default max players for a format (both sides); "any" = 14. */
export const defaultMaxPlayers = (f: GameFormat): number => (f === "any" ? 14 : 2 * { F5: 5, F6: 6, F7: 7, F8: 8, F11: 11 }[f]);
/** Default minimum (the game is "on" from here): 70 % of max, at least 2. */
export const defaultMinPlayers = (max: number): number => Math.max(2, Math.floor(max * 0.7));
/** Custom pins are public meeting places; stored rounded to 4 decimals (~11 m). */
export const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// ── request bodies / queries ────────────────────────────────────────────────
export const GamePlace = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pitch"), fieldId: uuid, reservationId: uuid.optional() }),
  z.object({ kind: z.literal("custom"), location: LatLng, name: z.string().trim().min(2).max(80) }),
  z.object({ kind: z.literal("place"), placeId: uuid }), // a user-added place (geom + name copied onto the game)
]);
export type GamePlace = z.infer<typeof GamePlace>;
const Recurrence = z.object({ weekly: z.literal(true), until: localDate.optional() });

export const CreateGameBody = z
  .object({
    groupId: uuid.optional(),
    title: z.string().trim().max(60).default(""),
    startsAt: isoDateTime,
    durationMin: z.number().int().min(15).max(360).default(60),
    timezone: z.string().refine(isValidTimeZone, "Unknown time zone").optional(), // required for custom pins
    place: GamePlace,
    format: GameFormat.default("any"),
    maxPlayers: z.number().int().min(2).max(40).optional(),
    minPlayers: z.number().int().min(2).max(40).optional(),
    costPerPlayerMinor: z.number().int().min(0).max(1_000_000_000).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    level: GameLevel.default("casual"),
    type: GameType.optional(), // default: internal for group games, open otherwise
    opponentGroupId: uuid.optional(),
    visibility: PlayVisibility.default("public"),
    recurrence: Recurrence.optional(),
    note: z.string().trim().max(280).default(""),
    organizerPlays: z.boolean().default(true),
    position: PositionHint.optional(),
  })
  .refine((b) => b.costPerPlayerMinor === undefined || b.currency !== undefined, { message: "currency is required with a cost", path: ["currency"] });
export type CreateGameBody = z.input<typeof CreateGameBody>;

export const PatchGameBody = z
  .object({
    title: z.string().trim().max(60),
    startsAt: isoDateTime,
    durationMin: z.number().int().min(15).max(360),
    timezone: z.string().refine(isValidTimeZone, "Unknown time zone"),
    place: GamePlace,
    format: GameFormat,
    maxPlayers: z.number().int().min(2).max(40),
    minPlayers: z.number().int().min(2).max(40),
    costPerPlayerMinor: z.number().int().min(0).max(1_000_000_000).nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
    level: GameLevel,
    visibility: PlayVisibility,
    recurrence: Recurrence.nullable(),
    note: z.string().trim().max(280),
  })
  .partial();
export const CancelGameBody = z.object({ reason: z.string().trim().max(280).default("") });
export const NearbyGamesQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(50).default(15),
  from: isoDateTime.optional(), // default now
  to: isoDateTime.optional(), // default from + 14 days
  format: GameFormat.optional(),
  level: GameLevel.optional(),
  type: GameType.optional(),
  freeSpots: queryBool.optional(), // true → only games with a free place (not full)
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const MyGamesQuery = z.object({ past: queryBool.default(false) });
export const JoinGameBody = z.object({
  message: z.string().trim().max(280).default(""),
  position: PositionHint.optional(),
  selfLevel: z.number().int().min(1).max(5).optional(),
});
export const AddGamePlayerBody = z.object({ userId: uuid, side: GameSide.optional(), position: PositionHint.optional() });
export const InviteGameBody = z.object({ userIds: z.array(uuid).min(1).max(20) });
export const PatchGamePlayerBody = z
  .object({ side: GameSide.nullable(), position: PositionHint, selfLevel: z.number().int().min(1).max(5).nullable() })
  .partial();
export const SplitTeamsBody = z.object({ seed: z.number().int().min(0).max(2_147_483_647).optional(), save: z.boolean().default(false) });
export const MakeGroupBody = z.object({
  name: z.string().trim().min(2).max(40),
  shortCode: z.string().trim().regex(/^[A-Za-z0-9]{2,4}$/).transform((s) => s.toUpperCase()).optional(),
  visibility: PlayVisibility.default("public"),
  description: z.string().trim().max(500).default(""),
  includeWaitlist: z.boolean().default(false),
});
export const GamePlayerParams = z.object({ id: uuid, userId: uuid });
export const PeopleNearbyQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(50).default(10),
  position: PositionHint.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const PeopleSearchQuery = z.object({ q: z.string().trim().min(2).max(40), limit: z.coerce.number().int().min(1).max(20).default(10) });
export const PlayProfileBody = z
  .object({
    preferredPositions: z.array(PositionHint).max(4),
    selfLevel: z.number().int().min(1).max(5).nullable(),
  })
  .partial();

// ── response DTOs ───────────────────────────────────────────────────────────
export type GamePlaceDTO = {
  kind: "pitch" | "custom";
  /** set when the game meets at a user-added place (kind stays "custom") */
  placeId: string | null;
  name: string;
  location: { lat: number; lng: number }; // pitch address or the custom meeting pin (public places, §2.4)
  pitch: PitchRef | null;
  field: FieldRef | null;
};
export type GameCounts = { in: number; waitlist: number; requested: number; max: number; min: number; freeSpots: number };
export type GameSummary = {
  id: string;
  title: string;
  type: GameType;
  format: GameFormat;
  level: GameLevel;
  visibility: "public" | "invite_only";
  status: GameStatus;
  startsAt: string;
  endsAt: string;
  durationMin: number;
  timezone: string;
  localDate: string; // in the game's time zone, Latin digits
  localTime: string;
  place: GamePlaceDTO;
  distanceKm: number | null; // rounded to 0.5 km
  counts: GameCounts;
  cost: { perPlayerMinor: number; currency: string } | null; // paid on the spot
  group: GroupRef | null;
  opponentGroup: GroupRef | null;
  organizer: UserRef | null;
  recurrence: { weekly: true; until: string | null } | null;
  myStatus: GamePlayerStatus | null;
  canManage: boolean;
  /** what POST /games/:id/join would do for the viewer right now */
  joinMode: "instant" | "waitlist" | "request" | "closed";
  /** open "need a player" post (until kickoff), else null */
  need: GameNeedDTO | null;
};
export type GamePlayerDTO = UserRef & {
  status: GamePlayerStatus;
  side: GameSide | null;
  position: PositionHint;
  isOrganizer: boolean;
  queuedAt: string;
  message: string; // join-request message (organizers + self only, else "")
  selfLevel: number | null; // self-rated level: only ever returned to that player (no ratings, §2.4)
};
export type GameDetail = GameSummary & {
  note: string;
  createdAt: string;
  players: GamePlayerDTO[]; // in + waitlist (waitlist in queue order)
  requests: GamePlayerDTO[]; // organizers only: requested + invited
  reservation: { id: string; status: string } | null;
  split: { saved: boolean; seed: number | null };
  seriesId: string | null;
  /** weekly RSVP: counts for organizers, `mine` for an asked regular; null when nobody was asked */
  rsvp: GameRsvpDTO | null;
};
export type SplitTeamsDTO = {
  seed: number;
  saved: boolean;
  sides: { A: GamePlayerDTO[]; B: GamePlayerDTO[] };
  balance: { A: { size: number; level: number; positions: Record<PositionHint, number> }; B: { size: number; level: number; positions: Record<PositionHint, number> } };
};
export type PersonNearbyDTO = UserRef & { areaLabel: string | null; distanceKm: number; preferredPositions: PositionHint[] };
export type PersonSearchDTO = UserRef & { areaLabel: string | null };
export type PlayProfileDTO = { preferredPositions: PositionHint[]; selfLevel: number | null; availableAsGuest: boolean };

// ── notifications (titleKey/bodyKey = `play:notify.<key>.title|body`) ───────
export const GAMES_NOTIFY = {
  "group.joinRequest": "groupJoinRequest",
  "group.requestApproved": "groupRequestApproved",
  "group.requestDeclined": "groupRequestDeclined",
  "group.added": "groupAdded",
  "group.removed": "groupRemoved",
  "group.promoted": "groupPromoted",
  "group.ownership": "groupOwnership",
  "game.new": "gameNew",
  "game.joinRequest": "gameJoinRequest",
  "game.requestApproved": "gameRequestApproved",
  "game.requestDeclined": "gameRequestDeclined",
  "game.added": "gameAdded",
  "game.removed": "gameRemoved",
  "game.invited": "gameInvited",
  "game.vsGroup": "gameVsGroup",
  "game.changed": "gameChanged",
  "game.cancelled": "gameCancelled",
  "game.full": "gameFull",
  "game.waitlistPromoted": "gameWaitlistPromoted",
  "game.teams": "gameTeams",
  "game.reminder": "gameReminder",
  "game.startingSoon": "gameStartingSoon",
  "game.playersNeeded": "gamePlayersNeeded",
  "game.rsvp": "gameRsvp",
} as const;
export type GamesNotifyKind = keyof typeof GAMES_NOTIFY;
export const gamesNotifyKeys = (kind: GamesNotifyKind) => ({
  titleKey: `play:notify.${GAMES_NOTIFY[kind]}.title`,
  bodyKey: `play:notify.${GAMES_NOTIFY[kind]}.body`,
});

// ── team splitter (pure, deterministic) ─────────────────────────────────────
export type SplitPlayer = { userId: string; position: PositionHint; level: number | null };
export type SplitResult = {
  A: string[];
  B: string[];
  balance: SplitTeamsDTO["balance"];
};

/** 32-bit FNV-1a hash (stable seeds from ids). */
export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 2147483647;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POSITION_ORDER: PositionHint[] = ["GK", "DF", "MF", "FW", "ANY"];
const emptyPositions = (): Record<PositionHint, number> => ({ GK: 0, DF: 0, MF: 0, FW: 0, ANY: 0 });

/**
 * Splits players into two balanced sides. Deterministic for (set of players, seed) — input order does not matter.
 * Sizes differ by at most 1; goalkeepers are spread first, then defenders, midfielders, forwards, "any"; inside each
 * position stronger self-rated players go first (missing level = 3), and each player joins the side with fewer
 * players of that position, then the lower level sum (snake draft). Ties are broken by the seeded PRNG.
 */
export function splitTeams(players: SplitPlayer[], seed: number): SplitResult {
  const rnd = mulberry32(seed);
  const pool = [...players].sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const shuffledIndex = new Map(pool.map((p, i) => [p.userId, i]));
  const lvl = (p: SplitPlayer) => p.level ?? 3;
  pool.sort(
    (a, b) =>
      POSITION_ORDER.indexOf(a.position) - POSITION_ORDER.indexOf(b.position) || lvl(b) - lvl(a) || shuffledIndex.get(a.userId)! - shuffledIndex.get(b.userId)!,
  );
  const side = { A: [] as string[], B: [] as string[] };
  const bal = { A: { size: 0, level: 0, positions: emptyPositions() }, B: { size: 0, level: 0, positions: emptyPositions() } };
  for (const p of pool) {
    let to: "A" | "B";
    if (bal.A.size !== bal.B.size) to = bal.A.size < bal.B.size ? "A" : "B";
    else if (bal.A.positions[p.position] !== bal.B.positions[p.position]) to = bal.A.positions[p.position] < bal.B.positions[p.position] ? "A" : "B";
    else if (bal.A.level !== bal.B.level) to = bal.A.level < bal.B.level ? "A" : "B";
    else to = rnd() < 0.5 ? "A" : "B";
    side[to].push(p.userId);
    bal[to].size++;
    bal[to].level += lvl(p);
    bal[to].positions[p.position]++;
  }
  return { A: side.A, B: side.B, balance: bal };
}

// ── FIFA-style player card & peer ratings ───────────────────────────────────
export type CardPosition = "GK" | "DEF" | "MID" | "FWD";
export type PlayerCardStats = { pac: number; sho: number; pas: number; dri: number; def: number; phy: number };

const statScore = z.number().int().min(40).max(99);
export const RatePlayerBody = z.object({
  gameId: uuid.optional(),
  pac: statScore,
  sho: statScore,
  pas: statScore,
  dri: statScore,
  def: statScore,
  phy: statScore,
});
export type RatePlayerBody = z.infer<typeof RatePlayerBody>;

/** Post-match rating (1–10, step 0.5). Final = 20% self + 80% teammates (see @pw/league rating.ts). */
export const MatchRatingBody = z.object({ value: z.number().min(1).max(10).refine((v) => Number.isInteger(v * 2), "Use steps of 0.5") });
export type MatchRatingSummary = {
  value: number;
  source: "combined" | "teammates" | "self" | "mock";
  selfValue: number | null;
  teammateAverage: number | null;
  teammateCount: number;
};
export type GameRatingsDTO = {
  gameId: string;
  /** Rating window: opens when the game ends, closes 14 days later. */
  opensAt: string;
  closesAt: string;
  open: boolean;
  /** Can the viewer rate in this game at all (played it, window open)? */
  canRate: boolean;
  players: { userId: string; displayName: string; avatarSeed: number; side: "A" | "B" | null; final: MatchRatingSummary | null; myValue: number | null; canRate: boolean; isMe: boolean }[];
};
/** Season summary on the player card: "Your rating" (self) vs "Team rating" (teammates). */
export type PlayerMatchRatingDTO = { average: number | null; selfAverage: number | null; teamAverage: number | null; games: number };

export type PlayerCardDTO = {
  userId: string;
  displayName: string;
  avatarSeed: number;
  areaLabel: string | null;
  position: CardPosition;
  preferredPositions: PositionHint[];
  primaryGroup: { id: string; name: string; shortCode: string; crestSeed: number } | null;
  ovr: number;
  stats: PlayerCardStats;
  ratingsCount: number;
  matchRating: PlayerMatchRatingDTO;
  gamesPlayed: number;
  goalsScored: number;
  groupsCount: number;
  canRate: boolean;
  alreadyRated: boolean;
  eligibleGameId: string | null;
  recentGames: { id: string; title: string; startsAt: string; placeName: string }[];
  /** followers / following counts and the viewer's relationship with this person */
  social: PersonSocialDTO;
  /** pickup-game career: finished games played, confirmed goals/assists, man-of-the-match awards (top match rating) */
  career: CareerStatsDTO;
};

// ── pickup-game stats ───────────────────────────────────────────────────────
export type CareerStatsDTO = { games: number; goals: number; assists: number; motm: number };
export const StatLine = z.object({ goals: z.number().int().min(0).max(50), assists: z.number().int().min(0).max(50) });
export const RecordStatsBody = z.object({
  players: z.array(StatLine.extend({ userId: z.string().uuid() })).min(1).max(40),
});
export type RecordStatsBody = z.infer<typeof RecordStatsBody>;
export const SubmitMyStatsBody = StatLine;
export type GameStatRowDTO = UserRef & { goals: number; assists: number; status: "pending" | "confirmed" | "none"; side: "A" | "B" | null };
export type GameStatsDTO = {
  gameId: string;
  /** the game has ended (and was not cancelled) */
  open: boolean;
  /** organizers record and confirm */
  canEdit: boolean;
  /** a player of the game may submit their own line */
  canSubmit: boolean;
  rows: GameStatRowDTO[];
  /** man of the match: highest final match rating (null when nobody was rated) */
  motm: string[];
  pending: number;
};

// ── need a player ───────────────────────────────────────────────────────────
/** Most nearby guests alerted per post; managers may post again only after closing (one open post per game). */
export const NEED_MAX_RECIPIENTS = 30;
/** Need posts per manager per hour (across games). */
export const NEED_POSTS_PER_HOUR = 5;
export const PostNeedBody = z.object({
  positions: z.array(PositionHint).max(4).default([]),
  count: z.number().int().min(1).max(10).default(1),
  note: z.string().trim().max(200).default(""),
});
export type PostNeedBody = z.input<typeof PostNeedBody>;
export type GameNeedDTO = { id: string; positions: PositionHint[]; count: number; note: string; expiresAt: string; createdAt: string; notified: number };
export type NeededGameDTO = GameSummary & { need: GameNeedDTO };

// ── live score ──────────────────────────────────────────────────────────────
/** Live scoring is open from kickoff until this long after the scheduled end. */
export const LIVE_GRACE_MIN = 30;
export const LiveGoalBody = z
  .object({ side: GameSide, scorerUserId: uuid.nullable().default(null), assistUserId: uuid.nullable().default(null) })
  .refine((b) => !b.assistUserId || b.assistUserId !== b.scorerUserId, { message: "Scorer and assist must differ", path: ["assistUserId"] });
export type LiveGoalBody = z.input<typeof LiveGoalBody>;
export type LiveEventDTO = { id: string; side: GameSide; scorer: UserRef | null; assist: UserRef | null; createdAt: string };
export type GameLiveDTO = {
  gameId: string;
  status: "idle" | "live" | "finished";
  /** inside the live window (kickoff → end + LIVE_GRACE_MIN) and not cancelled */
  window: boolean;
  canManage: boolean;
  score: { A: number; B: number };
  events: LiveEventDTO[]; // newest first
  players: (UserRef & { side: GameSide | null })[]; // players who are in (scorer / assist pickers)
};

// ── weekly RSVP ─────────────────────────────────────────────────────────────
/** Regulars of a weekly series are asked this long before kickoff. */
export const RSVP_LEAD_HOURS = 48;
export const RsvpBody = z.object({ answer: z.enum(["in", "out"]) });
export type GameRsvpDTO = {
  /** organizers only (else null): asked regulars by answer — in = currently in or waitlisted */
  counts: { asked: number; in: number; out: number; noReply: number } | null;
  /** the viewer was asked: their answer, "pending" while unanswered; null when not asked */
  mine: "in" | "out" | "pending" | null;
};

export function toCardPosition(positions: PositionHint[]): CardPosition {
  const first = positions.find((p) => p !== "ANY");
  if (first === "GK") return "GK";
  if (first === "DF") return "DEF";
  if (first === "MF") return "MID";
  return "FWD";
}

const BASE_STATS: Record<CardPosition, PlayerCardStats> = {
  FWD: { pac: 74, sho: 75, pas: 68, dri: 73, def: 46, phy: 69 },
  MID: { pac: 70, sho: 68, pas: 76, dri: 74, def: 64, phy: 70 },
  DEF: { pac: 68, sho: 54, pas: 67, dri: 62, def: 76, phy: 75 },
  GK: { pac: 58, sho: 48, pas: 68, dri: 56, def: 77, phy: 74 },
};

const OVR_WEIGHTS: Record<CardPosition, PlayerCardStats> = {
  FWD: { pac: 0.22, sho: 0.25, pas: 0.15, dri: 0.20, def: 0.05, phy: 0.13 },
  MID: { pac: 0.16, sho: 0.14, pas: 0.25, dri: 0.22, def: 0.13, phy: 0.10 },
  DEF: { pac: 0.16, sho: 0.06, pas: 0.14, dri: 0.10, def: 0.30, phy: 0.24 },
  GK: { pac: 0.10, sho: 0.06, pas: 0.20, dri: 0.12, def: 0.28, phy: 0.24 },
};

export function computeOvr(stats: PlayerCardStats, pos: CardPosition): number {
  const w = OVR_WEIGHTS[pos];
  return Math.min(99, Math.max(40, Math.round(stats.pac * w.pac + stats.sho * w.sho + stats.pas * w.pas + stats.dri * w.dri + stats.def * w.def + stats.phy * w.phy)));
}

/** Blends peer ratings with a light position-based prior (weight 2) so a single outlier vote cannot tank a card. */
export function computeCardStats(pos: CardPosition, ratings: PlayerCardStats[]): { stats: PlayerCardStats; ovr: number } {
  const base = BASE_STATS[pos];
  if (ratings.length === 0) return { stats: { ...base }, ovr: computeOvr(base, pos) };
  const prior = 2;
  const total = ratings.length + prior;
  const blend = (k: keyof PlayerCardStats) => Math.round((base[k] * prior + ratings.reduce((s, r) => s + r[k], 0)) / total);
  const stats: PlayerCardStats = { pac: blend("pac"), sho: blend("sho"), pas: blend("pas"), dri: blend("dri"), def: blend("def"), phy: blend("phy") };
  return { stats, ovr: computeOvr(stats, pos) };
}


