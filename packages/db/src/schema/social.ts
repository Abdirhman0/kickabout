// Social: following people, blocking, and short video clips (links to YouTube/TikTok/Instagram/…) from games and league matches.
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { games, groups } from "./groups.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** follower → followee. Privacy (users.follow_privacy) and blocks are enforced by the API on insert. */
export const userFollows = pgTable(
  "user_follows",
  {
    followerId: uuid("follower_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    followeeId: uuid("followee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followeeId] }),
    index("user_follows_followee_idx").on(t.followeeId, t.createdAt),
    check("user_follows_not_self_ck", sql`${t.followerId} <> ${t.followeeId}`),
  ],
);

/** blocker → blocked: the blocked user cannot follow the blocker and is removed from their followers. */
export const userBlocks = pgTable(
  "user_blocks",
  {
    blockerId: uuid("blocker_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    index("user_blocks_blocked_idx").on(t.blockedId),
    check("user_blocks_not_self_ck", sql`${t.blockerId} <> ${t.blockedId}`),
  ],
);

export const clipStatus = pgEnum("clip_status", ["pending", "public", "hidden"]);
export const clipProvider = pgEnum("clip_provider", ["youtube", "tiktok", "instagram", "other"]);

/**
 * A video clip is a link (we never host video). It belongs to a pickup game (+ its group), a league match (mock
 * data, string ids) or nothing (admin "classic" moments). Players' clips start `pending` — visible to the game/group —
 * and go `public` after 3 likes or approval by a coach/organizer of the group or an admin.
 */
export const clips = pgTable(
  "clips",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    url: text("url").notNull(),
    provider: clipProvider("provider").notNull().default("other"),
    title: text("title").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => groups.id, { onDelete: "set null" }),
    leagueMatchId: text("league_match_id"),
    status: clipStatus("status").notNull().default("pending"),
    isClassic: boolean("is_classic").notNull().default(false),
    likesCount: integer("likes_count").notNull().default(0),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: ts("approved_at"),
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clips_status_idx").on(t.status, t.createdAt),
    index("clips_game_idx").on(t.gameId),
    index("clips_group_idx").on(t.groupId),
    index("clips_league_match_idx").on(t.leagueMatchId),
    index("clips_created_by_idx").on(t.createdBy, t.createdAt),
  ],
);

export const clipTags = pgTable(
  "clip_tags",
  {
    clipId: uuid("clip_id").notNull().references(() => clips.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.clipId, t.userId] }), index("clip_tags_user_idx").on(t.userId)],
);

export const clipLikes = pgTable(
  "clip_likes",
  {
    clipId: uuid("clip_id").notNull().references(() => clips.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.clipId, t.userId] })],
);
