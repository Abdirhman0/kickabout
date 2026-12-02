import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { citext, geographyPoint } from "../types.ts";
import { followEntityType, followPrivacy, userLocale, userRole } from "./enums.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

// ── 7.4 Users & follows ─────────────────────────────────────────────────────
export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: citext("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull(),
  locale: userLocale("locale").notNull().default("en"),
  role: userRole("role").notNull().default("player"),
  homeGeom: geographyPoint("home_geom"),
  homeLabel: text("home_label"),
  availableAsGuest: boolean("available_as_guest").notNull().default(false),
  guestRadiusKm: integer("guest_radius_km").notNull().default(10),
  birthYear: integer("birth_year"),
  prefGlobe: boolean("pref_globe").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
  isDemo: boolean("is_demo").notNull().default(false),
  /** "Who can follow me": everyone (default) or only people who shared a finished game. */
  followPrivacy: followPrivacy("follow_privacy").notNull().default("everyone"),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const follows = pgTable(
  "follows",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    entityType: followEntityType("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.entityType, t.entityId] }), index("follows_entity_idx").on(t.entityType, t.entityId)],
);

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const notificationPrefs = pgTable("notification_prefs", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  goals: boolean("goals").notNull().default(true),
  kickoff: boolean("kickoff").notNull().default(false),
  playUpdates: boolean("play_updates").notNull().default(true),
  replayNotifications: boolean("replay_notifications").notNull().default(false),
  /** Notification centre kinds (in-app + push): someone followed me, my clip went public, game spot / request accepted, game starts in 1 h, chat. */
  follows: boolean("follows").notNull().default(true),
  clips: boolean("clips").notNull().default(true),
  gameSpots: boolean("game_spots").notNull().default(true),
  gameStarting: boolean("game_starting").notNull().default(true),
  weeklyRsvp: boolean("weekly_rsvp").notNull().default(true),
  chat: boolean("chat").notNull().default(true),
});

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    readAt: ts("read_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.createdAt),
    index("notifications_unread_idx").on(t.userId).where(sql`read_at is null`),
  ],
);
