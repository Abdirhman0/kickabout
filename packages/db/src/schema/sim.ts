import { boolean, date, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { simClipStatus, simMomentKind, simProvider, teamSide } from "./enums.ts";
import { fixtures } from "./football.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

// ── 7.3 Simulation ──────────────────────────────────────────────────────────
export const simSources = pgTable(
  "sim_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: simProvider("provider").notNull(),
    providerMatchId: text("provider_match_id").notNull(),
    title: text("title").notNull(),
    homeName: text("home_name").notNull(),
    awayName: text("away_name").notNull(),
    matchDate: date("match_date"),
    fps: integer("fps").notNull(),
    hasEvents: boolean("has_events").notNull().default(false),
    licenseNote: text("license_note").notNull(),
    fixtureId: uuid("fixture_id").references(() => fixtures.id, { onDelete: "set null" }),
  },
  (t) => [unique("sim_sources_provider_uq").on(t.provider, t.providerMatchId)],
);

export const simMoments = pgTable(
  "sim_moments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: uuid("source_id").notNull().references(() => simSources.id, { onDelete: "cascade" }),
    kind: simMomentKind("kind").notNull(),
    period: integer("period").notNull(),
    tStartMs: integer("t_start_ms").notNull(),
    tEndMs: integer("t_end_ms").notNull(),
    label: text("label").notNull(),
    teamSide: teamSide("team_side").notNull().default("none"),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("sim_moments_source_idx").on(t.sourceId, t.sort)],
);

export const simClips = pgTable("sim_clips", {
  id: uuid("id").defaultRandom().primaryKey(),
  momentId: uuid("moment_id").notNull().unique().references(() => simMoments.id, { onDelete: "cascade" }),
  status: simClipStatus("status").notNull().default("queued"),
  fps: integer("fps").notNull().default(25),
  frameCount: integer("frame_count"),
  objectKey: text("object_key"),
  error: text("error"),
  requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
});
