// Game-day tools for pickup games:
//  - "need a player" posts (one open post per game; nearby guests get one alert per game),
//  - live score (one session per game, goal events with scorer/assist; feeds game_player_stats when finished),
//  - weekly RSVP ("Are you in this week?") asked of a series' regulars 48 h before kickoff.
import { sql } from "drizzle-orm";
import { check, index, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { positionHint } from "./enums.ts";
import { games, gameSide } from "./groups.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const gameNeedStatus = pgEnum("game_need_status", ["open", "closed"]);
export const gameLiveStatus = pgEnum("game_live_status", ["live", "finished"]);
export const gameRsvpAnswer = pgEnum("game_rsvp_answer", ["in", "out"]);

export const gameNeeds = pgTable(
  "game_needs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    positions: positionHint("positions").array().notNull().default(sql`'{}'::position_hint[]`),
    count: smallint("count").notNull().default(1),
    note: text("note").notNull().default(""),
    status: gameNeedStatus("status").notNull().default("open"),
    /** kickoff: the post is shown and answerable until then */
    expiresAt: ts("expires_at").notNull(),
    notified: smallint("notified").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
    closedAt: ts("closed_at"),
  },
  (t) => [
    uniqueIndex("game_needs_one_open_uq").on(t.gameId).where(sql`${t.status} = 'open'`),
    index("game_needs_open_idx").on(t.status, t.expiresAt),
    check("game_needs_count_ck", sql`${t.count} between 1 and 10`),
  ],
);

/** Who was alerted about a game's need (each user at most once per game, across reposts). */
export const gameNeedAlerts = pgTable(
  "game_need_alerts",
  {
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] }), index("game_need_alerts_user_idx").on(t.userId)],
);

export const gameLive = pgTable("game_live", {
  gameId: uuid("game_id").primaryKey().references(() => games.id, { onDelete: "cascade" }),
  status: gameLiveStatus("status").notNull().default("live"),
  startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
});

export const gameLiveEvents = pgTable(
  "game_live_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    side: gameSide("side").notNull(),
    scorerUserId: uuid("scorer_user_id").references(() => users.id, { onDelete: "set null" }),
    assistUserId: uuid("assist_user_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("game_live_events_game_idx").on(t.gameId, t.createdAt)],
);

export const gameRsvps = pgTable(
  "game_rsvps",
  {
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    askedAt: ts("asked_at").notNull().defaultNow(),
    answer: gameRsvpAnswer("answer"),
    answeredAt: ts("answered_at"),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] }), index("game_rsvps_user_idx").on(t.userId)],
);
