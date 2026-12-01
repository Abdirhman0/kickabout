// Admin + places: user-added meeting places (beaches, parks, courts, unlisted pitches) and app-wide settings.
import { boolean, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { geographyPoint } from "../types.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const placeKind = pgEnum("place_kind", ["beach", "park", "pitch", "court", "other"]);

/** A spot anyone signed in can add anywhere in the world. Only its creator or an admin may edit or remove it. */
export const places = pgTable(
  "places",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: placeKind("kind").notNull().default("other"),
    name: text("name").notNull(),
    geom: geographyPoint("geom").notNull(),
    address: text("address"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    hidden: boolean("hidden").notNull().default(false),
  },
  (t) => [index("places_geom_gix").using("gist", t.geom), index("places_created_by_idx").on(t.createdBy)],
);

/** Small key/value store for operator switches (e.g. `hide_demo`). */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});
