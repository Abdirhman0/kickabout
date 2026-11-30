// Shared cups (World Cup-style tournaments). The bracket itself is the @pw/league `Cup` document (jsonb),
// computed and validated only on the server; `version` guards against concurrent edits.
import { index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** organizer: everything · manager: final scores, captains · captain: reports scores for their own team only. */
export const cupMemberRole = pgEnum("cup_member_role", ["organizer", "manager", "captain"]);
export const cupReportStatus = pgEnum("cup_report_status", ["pending", "confirmed", "rejected", "superseded"]);

export const cups = pgTable(
  "cups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    doc: jsonb("doc").notNull(),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [index("cups_updated_idx").on(t.updatedAt)],
);

export const cupMembers = pgTable(
  "cup_members",
  {
    cupId: uuid("cup_id").notNull().references(() => cups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: cupMemberRole("role").notNull(),
    /** For captains: the cup team (CupTeam.id inside `doc`) they lead. */
    teamId: text("team_id"),
    addedAt: ts("added_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.cupId, t.userId] })],
);

export const cupScoreReports = pgTable(
  "cup_score_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cupId: uuid("cup_id").notNull().references(() => cups.id, { onDelete: "cascade" }),
    matchId: text("match_id").notNull(),
    reportedBy: uuid("reported_by").references(() => users.id, { onDelete: "set null" }),
    /** Cup team of the reporter (a captain); null when reported by a manager on behalf of someone. */
    reporterTeamId: text("reporter_team_id"),
    homeGoals: integer("home_goals").notNull(),
    awayGoals: integer("away_goals").notNull(),
    homePens: integer("home_pens"),
    awayPens: integer("away_pens"),
    status: cupReportStatus("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    decidedAt: ts("decided_at"),
  },
  (t) => [index("cup_reports_cup_idx").on(t.cupId, t.status)],
);
