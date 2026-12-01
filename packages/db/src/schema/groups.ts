// v2 Phase B — casual groups & pickup games (docs/PLAN_V2.md §2, docs/API_GROUPS_GAMES.md).
// Lives beside the v1 `am_*` Play tables; a game may reference a pitch field (+ reservation) or a custom pin.
import { sql } from "drizzle-orm";
import {
  bigint, boolean, check, date, index, integer, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid, varchar,
} from "drizzle-orm/pg-core";
import { char, geographyPoint } from "../types.ts";
import { joinRequestStatus, positionHint } from "./enums.ts";
import { pitchFields, pitchReservations } from "./play.ts";
import { places } from "./places.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const playVisibility = pgEnum("play_visibility", ["public", "invite_only"]);
export const groupKind = pgEnum("group_kind", ["casual", "club"]);
export const groupRole = pgEnum("group_role", ["organizer", "co_organizer", "player"]);
export const gameFormat = pgEnum("game_format", ["F5", "F6", "F7", "F8", "F11", "any"]);
export const gameLevel = pgEnum("game_level", ["casual", "mixed", "competitive"]);
export const gameType = pgEnum("game_type", ["internal", "vs_group", "open"]);
export const gameStatus = pgEnum("game_status", ["scheduled", "full", "cancelled", "done"]);
export const gameRecurrence = pgEnum("game_recurrence", ["none", "weekly"]);
export const gamePlayerStatus = pgEnum("game_player_status", ["in", "waitlist", "requested", "invited", "declined", "left", "removed"]);
export const gameSide = pgEnum("game_side", ["A", "B"]);

export const groups = pgTable(
  "groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    shortCode: varchar("short_code", { length: 4 }).notNull(),
    crestSeed: integer("crest_seed").notNull(),
    homeGeom: geographyPoint("home_geom").notNull(), // rounded to 3 decimals; public pins use the 0.02° areaPoint
    homeLabel: text("home_label").notNull(),
    visibility: playVisibility("visibility").notNull().default("public"),
    kind: groupKind("kind").notNull().default("casual"),
    description: text("description").notNull().default(""),
    inviteCode: char(8)("invite_code").notNull().unique(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
    isDemo: boolean("is_demo").notNull().default(false),
    hidden: boolean("hidden").notNull().default(false), // admin: kept, but out of every public list
  },
  (t) => [index("groups_home_gix").using("gist", t.homeGeom)],
);

export const groupMembers = pgTable(
  "group_members",
  {
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: groupRole("role").notNull().default("player"),
    joinedAt: ts("joined_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    index("group_members_user_idx").on(t.userId),
    // exactly one organizer per group
    uniqueIndex("group_members_one_organizer").on(t.groupId).where(sql`role = 'organizer'`),
  ],
);

export const groupJoinRequests = pgTable(
  "group_join_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: joinRequestStatus("status").notNull().default("pending"),
    message: text("message").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
    respondedAt: ts("responded_at"),
    respondedBy: uuid("responded_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [uniqueIndex("group_join_requests_pending_uq").on(t.groupId, t.userId).where(sql`status = 'pending'`)],
);

export const games = pgTable(
  "games",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").references(() => groups.id, { onDelete: "set null" }),
    opponentGroupId: uuid("opponent_group_id").references(() => groups.id, { onDelete: "set null" }),
    organizerUserId: uuid("organizer_user_id").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull().default(""),
    startsAt: ts("starts_at").notNull(),
    durationMin: integer("duration_min").notNull().default(60),
    timezone: text("timezone").notNull(),
    // place: a listed pitch field (+ optional reservation) OR a custom pin. `geom`/`place_name` are always filled
    // (copied from the pitch for listed pitches) so nearby queries need no join.
    pitchFieldId: uuid("pitch_field_id").references(() => pitchFields.id, { onDelete: "set null" }),
    reservationId: uuid("reservation_id").references(() => pitchReservations.id, { onDelete: "set null" }),
    placeId: uuid("place_id").references(() => places.id, { onDelete: "set null" }), // user-added place (geom/name still copied)
    geom: geographyPoint("geom").notNull(),
    placeName: text("place_name").notNull(),
    format: gameFormat("format").notNull().default("any"),
    maxPlayers: integer("max_players").notNull(),
    minPlayers: integer("min_players").notNull(),
    costPerPlayerMinor: bigint("cost_per_player_minor", { mode: "number" }),
    currency: char(3)("currency"),
    level: gameLevel("level").notNull().default("casual"),
    type: gameType("type").notNull().default("open"),
    visibility: playVisibility("visibility").notNull().default("public"),
    status: gameStatus("status").notNull().default("scheduled"),
    recurrence: gameRecurrence("recurrence").notNull().default("none"),
    recurrenceUntil: date("recurrence_until"),
    seriesId: uuid("series_id"),
    nextCreated: boolean("next_created").notNull().default(false),
    splitSeed: integer("split_seed"),
    note: text("note").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    isDemo: boolean("is_demo").notNull().default(false),
    hidden: boolean("hidden").notNull().default(false), // admin: kept, but out of every public list
  },
  (t) => [
    index("games_geom_gix").using("gist", t.geom),
    index("games_starts_idx").on(t.status, t.startsAt),
    index("games_group_idx").on(t.groupId, t.startsAt),
    check("games_players_ck", sql`${t.minPlayers} >= 2 and ${t.maxPlayers} >= ${t.minPlayers} and ${t.maxPlayers} <= 40`),
    check("games_duration_ck", sql`${t.durationMin} between 15 and 360`),
    check("games_cost_ck", sql`${t.costPerPlayerMinor} is null or (${t.costPerPlayerMinor} >= 0 and ${t.currency} is not null)`),
  ],
);

export const gamePlayers = pgTable(
  "game_players",
  {
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: gamePlayerStatus("status").notNull(),
    side: gameSide("side"),
    position: positionHint("position").notNull().default("ANY"),
    selfLevel: smallint("self_level"), // 1..5, optional; used by the team splitter only
    message: text("message").notNull().default(""),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    queuedAt: ts("queued_at").notNull().defaultNow(), // waitlist / request order (reset on every status change)
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.userId] }),
    index("game_players_user_idx").on(t.userId, t.status),
    check("game_players_level_ck", sql`${t.selfLevel} is null or ${t.selfLevel} between 1 and 5`),
  ],
);

/** Opt-in play profile (preferred positions + self-rated level). Availability itself is users.available_as_guest. */
export const playerProfiles = pgTable(
  "player_profiles",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    preferredPositions: positionHint("preferred_positions").array().notNull().default(sql`'{}'::position_hint[]`),
    selfLevel: smallint("self_level"),
    goalsScored: integer("goals_scored").notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [check("player_profiles_level_ck", sql`${t.selfLevel} is null or ${t.selfLevel} between 1 and 5`)],
);

/** Peer post-match ratings for a player's 6 FIFA-style attributes (40..99). One rating per (rater, target, game). */
export const playerRatings = pgTable(
  "player_ratings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    targetUserId: uuid("target_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    raterUserId: uuid("rater_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "cascade" }),
    pac: smallint("pac").notNull(),
    sho: smallint("sho").notNull(),
    pas: smallint("pas").notNull(),
    dri: smallint("dri").notNull(),
    def: smallint("def").notNull(),
    phy: smallint("phy").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("player_ratings_target_idx").on(t.targetUserId),
    check("player_ratings_not_self_ck", sql`${t.targetUserId} <> ${t.raterUserId}`),
    check(
      "player_ratings_range_ck",
      sql`${t.pac} between 40 and 99 and ${t.sho} between 40 and 99 and ${t.pas} between 40 and 99 and ${t.dri} between 40 and 99 and ${t.def} between 40 and 99 and ${t.phy} between 40 and 99`,
    ),
  ],
);
