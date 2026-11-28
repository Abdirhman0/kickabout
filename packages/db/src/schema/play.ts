import { sql } from "drizzle-orm";
import {
  bigint, boolean, date, index, integer, pgTable, primaryKey, real, text, time, timestamp, unique, uuid, varchar, check,
} from "drizzle-orm/pg-core";
import { char, geographyPoint } from "../types.ts";
import {
  amMatchStatus, availabilityStatus, blockReason, challengeStatus, joinRequestStatus, matchFormat, memberRole,
  openSlotStatus, pitchSurface, positionHint, recurringStatus, reservationStatus, slotApplicationStatus,
} from "./enums.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

// ── 7.6 Pitches & owners (declared first: Play references fields) ───────────
export const pitches = pgTable("pitches", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  geom: geographyPoint("geom").notNull(),
  addressText: text("address_text").notNull().default(""),
  areaLabel: text("area_label").notNull().default(""),
  phone: text("phone"),
  whatsapp: text("whatsapp"),
  paymentMethods: text("payment_methods").array().notNull().default(sql`'{}'::text[]`),
  amenities: text("amenities").array().notNull().default(sql`'{}'::text[]`),
  timezone: text("timezone").notNull(),
  currency: char(3)("currency").notNull(),
  isClaimed: boolean("is_claimed").notNull().default(false),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const pitchFields = pgTable("pitch_fields", {
  id: uuid("id").defaultRandom().primaryKey(),
  pitchId: uuid("pitch_id").notNull().references(() => pitches.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  format: matchFormat("format").notNull(),
  surface: pitchSurface("surface").notNull().default("artificial"),
  indoor: boolean("indoor").notNull().default(false),
  active: boolean("active").notNull().default(true),
});

export const pitchScheduleRules = pgTable(
  "pitch_schedule_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fieldId: uuid("field_id").notNull().references(() => pitchFields.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(), // 0 = Sunday … 6 = Saturday
    openTime: time("open_time").notNull(),
    closeTime: time("close_time").notNull(), // may be <= open_time → closes after midnight
    slotMinutes: integer("slot_minutes").notNull().default(60),
    priceMinor: bigint("price_minor", { mode: "number" }).notNull(),
    peak: boolean("peak").notNull().default(false),
  },
  (t) => [
    check("rule_weekday_ck", sql`${t.weekday} between 0 and 6`),
    check("rule_slot_minutes_ck", sql`${t.slotMinutes} in (60, 90)`),
  ],
);

export const pitchBlocks = pgTable(
  "pitch_blocks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fieldId: uuid("field_id").notNull().references(() => pitchFields.id, { onDelete: "cascade" }),
    startAt: ts("start_at").notNull(),
    endAt: ts("end_at").notNull(),
    reason: blockReason("reason").notNull().default("phone_booking"),
    note: text("note"),
  },
  (t) => [index("pitch_blocks_field_idx").on(t.fieldId, t.startAt)],
);

export const pitchDeals = pgTable(
  "pitch_deals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fieldId: uuid("field_id").notNull().references(() => pitchFields.id, { onDelete: "cascade" }),
    startAt: ts("start_at").notNull(),
    endAt: ts("end_at").notNull(),
    discountPct: integer("discount_pct").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [check("deal_discount_ck", sql`${t.discountPct} between 5 and 70`)],
);

export const pitchRecurring = pgTable("pitch_recurring", {
  id: uuid("id").defaultRandom().primaryKey(),
  fieldId: uuid("field_id").notNull().references(() => pitchFields.id, { onDelete: "cascade" }),
  weekday: integer("weekday").notNull(),
  startTime: time("start_time").notNull(),
  durationMin: integer("duration_min").notNull(),
  label: text("label").notNull(),
  contactNote: text("contact_note"),
  fromDate: date("from_date").notNull(),
  toDate: date("to_date"),
  status: recurringStatus("status").notNull().default("active"),
});

export const searchDemandLog = pgTable("search_demand_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  geom: geographyPoint("geom").notNull(),
  radiusKm: real("radius_km").notNull(),
  wantedDate: date("wanted_date").notNull(),
  wantedStart: time("wanted_start"),
  format: matchFormat("format"),
  resultPitchIds: uuid("result_pitch_ids").array().notNull().default(sql`'{}'::uuid[]`),
  hadFreeSlot: boolean("had_free_slot").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ── 7.5 Play (amateur) ──────────────────────────────────────────────────────
export const amTeams = pgTable("am_teams", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  shortCode: varchar("short_code", { length: 4 }).notNull(),
  crestSeed: integer("crest_seed").notNull(),
  leaderUserId: uuid("leader_user_id").references(() => users.id, { onDelete: "set null" }),
  homeGeom: geographyPoint("home_geom").notNull(),
  homeLabel: text("home_label").notNull(),
  preferredFormat: matchFormat("preferred_format").notNull().default("F7"),
  bio: text("bio").notNull().default(""),
  inviteCode: char(8)("invite_code").notNull().unique(),
  createdAt: ts("created_at").notNull().defaultNow(),
  deletedAt: ts("deleted_at"),
  isDemo: boolean("is_demo").notNull().default(false),
});

export const amTeamMembers = pgTable(
  "am_team_members",
  {
    teamId: uuid("team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull().default("member"),
    joinedAt: ts("joined_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })],
);

export const amJoinRequests = pgTable("am_join_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  teamId: uuid("team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: joinRequestStatus("status").notNull().default("pending"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const amChallenges = pgTable(
  "am_challenges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fromTeamId: uuid("from_team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
    toTeamId: uuid("to_team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
    fieldId: uuid("field_id").notNull().references(() => pitchFields.id),
    slotStart: ts("slot_start").notNull(),
    slotEnd: ts("slot_end").notNull(),
    format: matchFormat("format").notNull(),
    message: text("message").notNull().default(""),
    status: challengeStatus("status").notNull().default("pending"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    respondedAt: ts("responded_at"),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [index("am_challenges_to_idx").on(t.toTeamId, t.status), index("am_challenges_from_idx").on(t.fromTeamId, t.createdAt)],
);

export const pitchReservations = pgTable(
  "pitch_reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fieldId: uuid("field_id").notNull().references(() => pitchFields.id, { onDelete: "cascade" }),
    startAt: ts("start_at").notNull(),
    endAt: ts("end_at").notNull(),
    requesterUserId: uuid("requester_user_id").references(() => users.id, { onDelete: "set null" }),
    amTeamId: uuid("am_team_id").references(() => amTeams.id, { onDelete: "set null" }),
    amMatchId: uuid("am_match_id"),
    status: reservationStatus("status").notNull().default("requested"),
    quotedPriceMinor: bigint("quoted_price_minor", { mode: "number" }).notNull(),
    currency: char(3)("currency").notNull(),
    contactNote: text("contact_note").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [index("pitch_reservations_field_idx").on(t.fieldId, t.startAt), index("pitch_reservations_status_idx").on(t.status, t.expiresAt)],
  // EXCLUDE USING gist constraint is added in sql/post.sql (not expressible in drizzle).
);

export const amMatches = pgTable("am_matches", {
  id: uuid("id").defaultRandom().primaryKey(),
  challengeId: uuid("challenge_id").unique().references(() => amChallenges.id, { onDelete: "set null" }),
  homeTeamId: uuid("home_team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
  awayTeamId: uuid("away_team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
  fieldId: uuid("field_id").notNull().references(() => pitchFields.id),
  format: matchFormat("format").notNull().default("F7"),
  slotStart: ts("slot_start").notNull(),
  slotEnd: ts("slot_end").notNull(),
  status: amMatchStatus("status").notNull().default("awaiting_pitch"),
  reservationId: uuid("reservation_id").references(() => pitchReservations.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const amAvailability = pgTable(
  "am_availability",
  {
    matchId: uuid("match_id").notNull().references(() => amMatches.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
    status: availabilityStatus("status").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.userId] })],
);

export const amOpenSlots = pgTable("am_open_slots", {
  id: uuid("id").defaultRandom().primaryKey(),
  matchId: uuid("match_id").notNull().references(() => amMatches.id, { onDelete: "cascade" }),
  teamId: uuid("team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
  needed: integer("needed").notNull(),
  positionHint: positionHint("position_hint").notNull().default("ANY"),
  status: openSlotStatus("status").notNull().default("open"),
});

export const amSlotApplications = pgTable(
  "am_slot_applications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    openSlotId: uuid("open_slot_id").notNull().references(() => amOpenSlots.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: slotApplicationStatus("status").notNull().default("pending"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("am_slot_applications_uq").on(t.openSlotId, t.userId)],
);

export const amBlocks = pgTable(
  "am_blocks",
  {
    teamId: uuid("team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
    blockedTeamId: uuid("blocked_team_id").notNull().references(() => amTeams.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.blockedTeamId] })],
);

export const reports = pgTable("reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  reporterUserId: uuid("reporter_user_id").references(() => users.id, { onDelete: "set null" }),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});
