// Short invite links (/i/:code) for games and groups. A link made by a group organizer also joins the group
// (it resolves to the group's current invite code); every other link just opens the page.
import { boolean, index, pgEnum, pgTable, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const shareKind = pgEnum("share_kind", ["game", "group"]);

export const shareLinks = pgTable(
  "share_links",
  {
    code: varchar("code", { length: 12 }).primaryKey(),
    kind: shareKind("kind").notNull(),
    targetId: uuid("target_id").notNull(),
    grantsJoin: boolean("grants_join").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("share_links_target_uq").on(t.kind, t.targetId, t.grantsJoin), index("share_links_created_by_idx").on(t.createdBy)],
);
