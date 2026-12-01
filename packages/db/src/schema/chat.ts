// Game & group chat: plain text messages (no media), one room per game and per group.
import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { games, groups } from "./groups.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** soft delete by the author or a moderator: the row stays as "message deleted" */
    deletedAt: ts("deleted_at"),
    deletedBy: uuid("deleted_by").references(() => users.id, { onDelete: "set null" }),
    /** admin moderation (reports queue): out of the room for everyone */
    hidden: boolean("hidden").notNull().default(false),
  },
  (t) => [
    index("chat_messages_game_idx").on(t.gameId, t.createdAt),
    index("chat_messages_group_idx").on(t.groupId, t.createdAt),
    check("chat_messages_room_ck", sql`(${t.gameId} is null) <> (${t.groupId} is null)`),
    check("chat_messages_body_ck", sql`char_length(${t.body}) between 1 and 1000`),
  ],
);

/** Per user and room ("game:{id}" | "group:{id}"): read position and the last batched "new messages" notification. */
export const chatReads = pgTable(
  "chat_reads",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    room: text("room").notNull(),
    lastReadAt: ts("last_read_at"),
    lastNotifiedAt: ts("last_notified_at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.room] })],
);
