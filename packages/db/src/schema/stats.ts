// Pickup-game stats: goals / assists per player per finished game. Organizers record them (confirmed at once);
// players may submit their own line, which counts once an organizer confirms it.
import { sql } from "drizzle-orm";
import { check, index, pgEnum, pgTable, primaryKey, smallint, timestamp, uuid } from "drizzle-orm/pg-core";
import { games } from "./groups.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const gameStatStatus = pgEnum("game_stat_status", ["pending", "confirmed"]);

export const gamePlayerStats = pgTable(
  "game_player_stats",
  {
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    goals: smallint("goals").notNull().default(0),
    assists: smallint("assists").notNull().default(0),
    status: gameStatStatus("status").notNull().default("pending"),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.userId] }),
    index("game_player_stats_user_idx").on(t.userId, t.status),
    check("game_player_stats_range_ck", sql`${t.goals} between 0 and 50 and ${t.assists} between 0 and 50`),
  ],
);
