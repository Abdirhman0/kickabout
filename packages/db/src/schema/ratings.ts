// Post-match ratings for pickup games: each player rates himself and his teammates, 1–10 in steps of 0.5.
// The final rating shown everywhere = @pw/league computeFinalRating (20% self, 80% teammates' average).
import { sql } from "drizzle-orm";
import { check, index, numeric, pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { games } from "./groups.ts";
import { users } from "./users.ts";

export const gameMatchRatings = pgTable(
  "game_match_ratings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    raterUserId: uuid("rater_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    targetUserId: uuid("target_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    value: numeric("value", { precision: 3, scale: 1, mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("game_match_ratings_uq").on(t.gameId, t.raterUserId, t.targetUserId),
    index("game_match_ratings_target_idx").on(t.targetUserId),
    check("game_match_ratings_value_ck", sql`${t.value} between 1 and 10 and (${t.value} * 2) = floor(${t.value} * 2)`),
  ],
);
