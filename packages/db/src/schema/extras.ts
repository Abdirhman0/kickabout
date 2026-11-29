// Extras tray modules (PLAN_V2 §5). game_id / group_id deliberately carry NO foreign keys yet: the groups/games
// tables live on another workstream's branch. FKs (on delete cascade) are added in the integration migration.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { char } from "../types.ts";
import { users } from "./users.ts";
import { games } from "./groups.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const extrasCostMode = pgEnum("extras_cost_mode", ["total", "per_player"]);
export const extrasPollScope = pgEnum("extras_poll_scope", ["game", "group"]);
export const extrasPollStatus = pgEnum("extras_poll_status", ["open", "closed"]);
export const extrasItemKind = pgEnum("extras_item_kind", ["ball", "bibs", "cones", "water", "first_aid", "pump", "custom"]);

/** Tray layout per user: { surfaces: { playHome: ModuleId[], gamePage: ModuleId[] } }. */
export const extrasLayouts = pgTable("extras_layouts", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  layout: jsonb("layout").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Cost splitter config, one row per game (cash on the spot — nothing is charged). */
export const extrasGameCosts = pgTable(
  "extras_game_costs",
  {
    gameId: uuid("game_id").primaryKey().references(() => games.id, { onDelete: "cascade" }),
    mode: extrasCostMode("mode").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: char(3)("currency").notNull(),
    note: text("note").notNull().default(""),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [check("extras_cost_amount_ck", sql`${t.amountMinor} >= 0`)],
);

/** Who has paid (marked by an organizer). */
export const extrasGameCostPayments = pgTable(
  "extras_game_cost_payments",
  {
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    paid: boolean("paid").notNull().default(false),
    markedBy: uuid("marked_by").references(() => users.id, { onDelete: "set null" }),
    paidAt: ts("paid_at"),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);

export const extrasPolls = pgTable(
  "extras_polls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scope: extrasPollScope("scope").notNull(),
    scopeId: uuid("scope_id").notNull(), // games.id or groups.id (no FK: polymorphic + not on main yet)
    title: text("title").notNull().default(""),
    status: extrasPollStatus("status").notNull().default("open"),
    winningOptionId: uuid("winning_option_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    closedAt: ts("closed_at"),
  },
  (t) => [index("extras_polls_scope_idx").on(t.scope, t.scopeId, t.createdAt)],
);

export const extrasPollOptions = pgTable(
  "extras_poll_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pollId: uuid("poll_id").notNull().references(() => extrasPolls.id, { onDelete: "cascade" }),
    startsAt: ts("starts_at").notNull(),
    durationMin: integer("duration_min"),
    position: integer("position").notNull(),
  },
  (t) => [index("extras_poll_options_poll_idx").on(t.pollId, t.position)],
);

export const extrasPollVotes = pgTable(
  "extras_poll_votes",
  {
    optionId: uuid("option_id").notNull().references(() => extrasPollOptions.id, { onDelete: "cascade" }),
    pollId: uuid("poll_id").notNull().references(() => extrasPolls.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.optionId, t.userId] }), index("extras_poll_votes_poll_idx").on(t.pollId, t.userId)],
);

export const extrasGameItems = pgTable(
  "extras_game_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
    kind: extrasItemKind("kind").notNull(),
    label: text("label"),
    quantity: integer("quantity").notNull().default(1),
    claimedBy: uuid("claimed_by").references(() => users.id, { onDelete: "set null" }),
    claimedAt: ts("claimed_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("extras_game_items_game_idx").on(t.gameId, t.createdAt),
    check("extras_item_qty_ck", sql`${t.quantity} between 1 and 50`),
  ],
);
