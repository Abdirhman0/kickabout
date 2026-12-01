// Group leagues: an organizer turns a group into a small league — teams made of members, round-robin fixtures,
// results with scorers, an automatic table and top scorers. One league per group.
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { groups } from "./groups.ts";
import { users } from "./users.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const groupLeagueStatus = pgEnum("group_league_status", ["setup", "active", "finished"]);

export const groupLeagues = pgTable(
  "group_leagues",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: groupLeagueStatus("status").notNull().default("setup"),
    /** home and away (each pair meets twice) */
    doubleRound: boolean("double_round").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("group_leagues_group_uq").on(t.groupId)],
);

export const groupLeagueTeams = pgTable(
  "group_league_teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    leagueId: uuid("league_id").notNull().references(() => groupLeagues.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** crest colour seed */
    seed: integer("seed").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("group_league_teams_league_idx").on(t.leagueId), uniqueIndex("group_league_teams_name_uq").on(t.leagueId, t.name)],
);

/** A member plays for one team per league. */
export const groupLeagueMembers = pgTable(
  "group_league_members",
  {
    leagueId: uuid("league_id").notNull().references(() => groupLeagues.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => groupLeagueTeams.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.userId] }), index("group_league_members_team_idx").on(t.teamId)],
);

export const groupLeagueFixtures = pgTable(
  "group_league_fixtures",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    leagueId: uuid("league_id").notNull().references(() => groupLeagues.id, { onDelete: "cascade" }),
    round: smallint("round").notNull(),
    homeTeamId: uuid("home_team_id").notNull().references(() => groupLeagueTeams.id, { onDelete: "cascade" }),
    awayTeamId: uuid("away_team_id").notNull().references(() => groupLeagueTeams.id, { onDelete: "cascade" }),
    homeGoals: smallint("home_goals"),
    awayGoals: smallint("away_goals"),
    playedAt: ts("played_at"),
  },
  (t) => [
    index("group_league_fixtures_league_idx").on(t.leagueId, t.round),
    check("group_league_fixtures_teams_ck", sql`${t.homeTeamId} <> ${t.awayTeamId}`),
    check("group_league_fixtures_score_ck", sql`(${t.homeGoals} is null) = (${t.awayGoals} is null) and coalesce(${t.homeGoals}, 0) between 0 and 99 and coalesce(${t.awayGoals}, 0) between 0 and 99`),
  ],
);

export const groupLeagueScorers = pgTable(
  "group_league_scorers",
  {
    fixtureId: uuid("fixture_id").notNull().references(() => groupLeagueFixtures.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => groupLeagueTeams.id, { onDelete: "cascade" }),
    goals: smallint("goals").notNull(),
  },
  (t) => [primaryKey({ columns: [t.fixtureId, t.userId] }), check("group_league_scorers_goals_ck", sql`${t.goals} between 1 and 99`)],
);
