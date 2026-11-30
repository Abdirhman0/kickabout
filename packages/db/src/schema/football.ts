import { sql } from "drizzle-orm";
import {
  bigint, bigserial, boolean, date, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, unique, uniqueIndex, uuid, varchar,
} from "drizzle-orm/pg-core";
import { char, geographyPoint } from "../types.ts";
import {
  budgetPool, careerSource, fixtureEventType, fixtureSource, fixtureStatus, geoPrecision, leagueKind, playerPosition,
  replayKind, replayStatus, showcaseStatus, xrefEntityType, xrefProvider,
} from "./enums.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

// ── 7.1 Football reference ──────────────────────────────────────────────────
export const countries = pgTable("countries", {
  id: uuid("id").defaultRandom().primaryKey(),
  iso2: char(2)("iso2").notNull().unique(),
  name: text("name").notNull(),
  wikidataQid: text("wikidata_qid").unique(),
  centroid: geographyPoint("centroid"),
});

export const venues = pgTable("venues", {
  id: uuid("id").defaultRandom().primaryKey(),
  wikidataQid: text("wikidata_qid").unique(),
  afVenueId: integer("af_venue_id").unique(),
  name: text("name").notNull(),
  city: text("city"),
  capacity: integer("capacity"),
  geom: geographyPoint("geom"),
  modelKey: text("model_key"),
});

export const leagues = pgTable("leagues", {
  id: uuid("id").defaultRandom().primaryKey(),
  wikidataQid: text("wikidata_qid").unique(),
  afLeagueId: integer("af_league_id").unique(),
  fdCode: text("fd_code"),
  name: text("name").notNull(),
  shortName: text("short_name"),
  countryId: uuid("country_id").references(() => countries.id),
  kind: leagueKind("kind").notNull().default("league"),
  tier: integer("tier"),
  logoKey: text("logo_key"),
  // v2 Phase C (open match sources): tracked-competition metadata + provider logo URL fallback
  competitionKey: text("competition_key").unique(),
  countryName: text("country_name"),
  priority: integer("priority"),
  logoUrl: text("logo_url"),
});

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    wikidataQid: text("wikidata_qid").unique(),
    afTeamId: integer("af_team_id").unique(),
    name: text("name").notNull(),
    shortName: varchar("short_name", { length: 4 }).notNull(),
    countryId: uuid("country_id").references(() => countries.id),
    founded: integer("founded"),
    isNational: boolean("is_national").notNull().default(false),
    venueId: uuid("venue_id").references(() => venues.id),
    logoKey: text("logo_key"),
    /** Provider logo URL (fallback when the MinIO copy in logo_key is missing). */
    logoUrl: text("logo_url"),
    primaryColor: char(7)("primary_color"),
    secondaryColor: char(7)("secondary_color"),
    notability: integer("notability").notNull().default(0),
  },
  (t) => [index("teams_country_idx").on(t.countryId)],
);

export const players = pgTable(
  "players",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    wikidataQid: text("wikidata_qid").unique(),
    afPlayerId: integer("af_player_id").unique(),
    fullName: text("full_name").notNull(),
    knownAs: text("known_as").notNull(),
    birthDate: date("birth_date"),
    nationalityCountryId: uuid("nationality_country_id").references(() => countries.id),
    position: playerPosition("position").notNull().default("UNK"),
    heightCm: integer("height_cm"),
    currentTeamId: uuid("current_team_id").references(() => teams.id),
    notability: integer("notability").notNull().default(0),
  },
  (t) => [index("players_current_team_idx").on(t.currentTeamId)],
);

export const coaches = pgTable("coaches", {
  id: uuid("id").defaultRandom().primaryKey(),
  wikidataQid: text("wikidata_qid").unique(),
  fullName: text("full_name").notNull(),
  nationalityCountryId: uuid("nationality_country_id").references(() => countries.id),
});

export const playerCareer = pgTable(
  "player_career",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    startYear: integer("start_year"),
    endYear: integer("end_year"),
    apps: integer("apps"),
    goals: integer("goals"),
    source: careerSource("source").notNull().default("wikidata"),
  },
  (t) => [index("player_career_player_idx").on(t.playerId), index("player_career_team_idx").on(t.teamId)],
);

export const coachCareer = pgTable(
  "coach_career",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    coachId: uuid("coach_id").notNull().references(() => coaches.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    startYear: integer("start_year"),
    endYear: integer("end_year"),
  },
  (t) => [index("coach_career_team_idx").on(t.teamId)],
);

export const leagueTeams = pgTable(
  "league_teams",
  {
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    season: integer("season").notNull(),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.teamId, t.season] })],
);

export const entityXref = pgTable(
  "entity_xref",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: xrefProvider("provider").notNull(),
    providerId: text("provider_id").notNull(),
    entityType: xrefEntityType("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    confidence: real("confidence").notNull().default(1),
    isManual: boolean("is_manual").notNull().default(false),
  },
  (t) => [unique("entity_xref_provider_uq").on(t.provider, t.providerId, t.entityType), index("entity_xref_entity_idx").on(t.entityId)],
);

// ── 7.2 Fixtures & live ─────────────────────────────────────────────────────
export const replayRuns = pgTable("replay_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  kind: replayKind("kind").notNull(),
  sourceDate: date("source_date").notNull(),
  speed: real("speed").notNull().default(6),
  startedAt: ts("started_at").notNull().defaultNow(),
  stoppedAt: ts("stopped_at"),
  status: replayStatus("status").notNull().default("running"),
});

export const fixtures = pgTable(
  "fixtures",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    afFixtureId: integer("af_fixture_id"),
    source: fixtureSource("source").notNull().default("live"),
    replayRunId: uuid("replay_run_id").references(() => replayRuns.id, { onDelete: "cascade" }),
    leagueId: uuid("league_id").notNull().references(() => leagues.id),
    season: integer("season").notNull(),
    round: text("round"),
    kickoffUtc: ts("kickoff_utc").notNull(),
    status: fixtureStatus("status").notNull().default("NS"),
    elapsed: integer("elapsed"),
    homeTeamId: uuid("home_team_id").notNull().references(() => teams.id),
    awayTeamId: uuid("away_team_id").notNull().references(() => teams.id),
    homeGoals: integer("home_goals"),
    awayGoals: integer("away_goals"),
    venueId: uuid("venue_id").references(() => venues.id),
    geom: geographyPoint("geom"),
    geoPrecision: geoPrecision("geo_precision"),
    seq: bigint("seq", { mode: "number" }).notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    // v2 Phase C: fixtures from key-less sources (ESPN, TheSportsDB) are identified by (provider, provider_fixture_id)
    provider: xrefProvider("provider"),
    providerFixtureId: text("provider_fixture_id"),
    statusLong: text("status_long"),
    minuteLabel: text("minute_label"),
    h2h: jsonb("h2h"),
  },
  (t) => [
    // v1 semantics kept for API-Football / replay rows (replay_run_id NULLs compare equal); rows without af_fixture_id are exempt.
    uniqueIndex("fixtures_af_source_run_uq")
      .on(t.afFixtureId, t.source, sql`coalesce(${t.replayRunId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.afFixtureId} is not null`),
    uniqueIndex("fixtures_provider_source_run_uq")
      .on(t.provider, t.providerFixtureId, t.source, sql`coalesce(${t.replayRunId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.providerFixtureId} is not null`),
    index("fixtures_kickoff_idx").on(t.kickoffUtc),
    index("fixtures_status_idx").on(t.status),
  ],
);

export const fixtureEvents = pgTable(
  "fixture_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fixtureId: uuid("fixture_id").notNull().references(() => fixtures.id, { onDelete: "cascade" }),
    minute: integer("minute").notNull(),
    extra: integer("extra"),
    teamId: uuid("team_id").notNull().references(() => teams.id),
    playerId: uuid("player_id").references(() => players.id),
    assistPlayerId: uuid("assist_player_id").references(() => players.id),
    playerName: text("player_name"),
    assistName: text("assist_name"),
    type: fixtureEventType("type").notNull(),
    detail: text("detail").notNull(),
    comments: text("comments"),
    dedupeKey: text("dedupe_key").notNull().unique(),
  },
  (t) => [index("fixture_events_fixture_idx").on(t.fixtureId)],
);

export const fixtureStats = pgTable(
  "fixture_stats",
  {
    fixtureId: uuid("fixture_id").notNull().references(() => fixtures.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id),
    key: text("key").notNull(),
    valueNum: real("value_num"),
    valueText: text("value_text"),
  },
  (t) => [primaryKey({ columns: [t.fixtureId, t.teamId, t.key] })],
);

export const fixtureStatSamples = pgTable(
  "fixture_stat_samples",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fixtureId: uuid("fixture_id").notNull().references(() => fixtures.id, { onDelete: "cascade" }),
    sampledAt: ts("sampled_at").notNull().defaultNow(),
    payload: jsonb("payload").notNull(),
  },
  (t) => [index("fixture_stat_samples_fixture_idx").on(t.fixtureId, t.sampledAt)],
);

export const fixtureLineups = pgTable(
  "fixture_lineups",
  {
    fixtureId: uuid("fixture_id").notNull().references(() => fixtures.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id),
    formation: text("formation"),
    coachId: uuid("coach_id").references(() => coaches.id),
    coachName: text("coach_name"),
    players: jsonb("players").notNull(),
  },
  (t) => [primaryKey({ columns: [t.fixtureId, t.teamId] })],
);

export const outbox = pgTable(
  "outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    stream: text("stream"),
    channel: text("channel"),
    envelope: jsonb("envelope").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    publishedAt: ts("published_at"),
  },
  (t) => [index("outbox_unpublished_idx").on(t.id).where(sql`published_at IS NULL`)],
);

export const ingestSnapshots = pgTable(
  "ingest_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: text("provider").notNull(),
    endpoint: text("endpoint").notNull(),
    params: jsonb("params").notNull(),
    fetchedAt: ts("fetched_at").notNull().defaultNow(),
    httpStatus: integer("http_status").notNull(),
    body: jsonb("body"),
    calls: integer("calls").notNull().default(1),
  },
  (t) => [index("ingest_snapshots_fetched_idx").on(t.fetchedAt)],
);

export const apiBudgetLedger = pgTable(
  "api_budget_ledger",
  {
    day: date("day").notNull(),
    pool: budgetPool("pool").notNull(),
    used: integer("used").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    limit: integer("limit_").notNull(),
    exhausted: boolean("exhausted").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.day, t.pool] })],
);

export const apiCallsLog = pgTable("api_calls_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  day: date("day").notNull(),
  pool: budgetPool("pool").notNull(),
  provider: text("provider").notNull(),
  endpoint: text("endpoint").notNull(),
  params: jsonb("params").notNull(),
  status: integer("status"),
  remainingHeader: integer("remaining_header"),
  at: ts("at").notNull().defaultNow(),
});

export const showcaseWindows = pgTable("showcase_windows", {
  id: uuid("id").defaultRandom().primaryKey(),
  startUtc: ts("start_utc").notNull(),
  durationMin: integer("duration_min").notNull().default(15),
  reserveCalls: integer("reserve_calls").notNull(),
  usedCalls: integer("used_calls").notNull().default(0),
  status: showcaseStatus("status").notNull().default("scheduled"),
});
