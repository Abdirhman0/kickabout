CREATE TYPE "public"."game_stat_status" AS ENUM('pending', 'confirmed');--> statement-breakpoint
CREATE TYPE "public"."share_kind" AS ENUM('game', 'group');--> statement-breakpoint
CREATE TYPE "public"."group_league_status" AS ENUM('setup', 'active', 'finished');--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid,
	"group_id" uuid,
	"user_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"hidden" boolean DEFAULT false NOT NULL,
	CONSTRAINT "chat_messages_room_ck" CHECK (("chat_messages"."game_id" is null) <> ("chat_messages"."group_id" is null)),
	CONSTRAINT "chat_messages_body_ck" CHECK (char_length("chat_messages"."body") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "chat_reads" (
	"user_id" uuid NOT NULL,
	"room" text NOT NULL,
	"last_read_at" timestamp with time zone,
	"last_notified_at" timestamp with time zone,
	CONSTRAINT "chat_reads_user_id_room_pk" PRIMARY KEY("user_id","room")
);
--> statement-breakpoint
CREATE TABLE "game_player_stats" (
	"game_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"goals" smallint DEFAULT 0 NOT NULL,
	"assists" smallint DEFAULT 0 NOT NULL,
	"status" "game_stat_status" DEFAULT 'pending' NOT NULL,
	"submitted_by" uuid,
	"confirmed_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_player_stats_game_id_user_id_pk" PRIMARY KEY("game_id","user_id"),
	CONSTRAINT "game_player_stats_range_ck" CHECK ("game_player_stats"."goals" between 0 and 50 and "game_player_stats"."assists" between 0 and 50)
);
--> statement-breakpoint
CREATE TABLE "share_links" (
	"code" varchar(12) PRIMARY KEY NOT NULL,
	"kind" "share_kind" NOT NULL,
	"target_id" uuid NOT NULL,
	"grants_join" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_league_fixtures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league_id" uuid NOT NULL,
	"round" smallint NOT NULL,
	"home_team_id" uuid NOT NULL,
	"away_team_id" uuid NOT NULL,
	"home_goals" smallint,
	"away_goals" smallint,
	"played_at" timestamp with time zone,
	CONSTRAINT "group_league_fixtures_teams_ck" CHECK ("group_league_fixtures"."home_team_id" <> "group_league_fixtures"."away_team_id"),
	CONSTRAINT "group_league_fixtures_score_ck" CHECK (("group_league_fixtures"."home_goals" is null) = ("group_league_fixtures"."away_goals" is null) and coalesce("group_league_fixtures"."home_goals", 0) between 0 and 99 and coalesce("group_league_fixtures"."away_goals", 0) between 0 and 99)
);
--> statement-breakpoint
CREATE TABLE "group_league_members" (
	"league_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "group_league_members_league_id_user_id_pk" PRIMARY KEY("league_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "group_league_scorers" (
	"fixture_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"goals" smallint NOT NULL,
	CONSTRAINT "group_league_scorers_fixture_id_user_id_pk" PRIMARY KEY("fixture_id","user_id"),
	CONSTRAINT "group_league_scorers_goals_ck" CHECK ("group_league_scorers"."goals" between 1 and 99)
);
--> statement-breakpoint
CREATE TABLE "group_league_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league_id" uuid NOT NULL,
	"name" text NOT NULL,
	"seed" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_leagues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" "group_league_status" DEFAULT 'setup' NOT NULL,
	"double_round" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD COLUMN "follows" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD COLUMN "clips" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD COLUMN "game_spots" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD COLUMN "game_starting" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD COLUMN "chat" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reads" ADD CONSTRAINT "chat_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_player_stats" ADD CONSTRAINT "game_player_stats_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_player_stats" ADD CONSTRAINT "game_player_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_player_stats" ADD CONSTRAINT "game_player_stats_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_player_stats" ADD CONSTRAINT "game_player_stats_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_fixtures" ADD CONSTRAINT "group_league_fixtures_league_id_group_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."group_leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_fixtures" ADD CONSTRAINT "group_league_fixtures_home_team_id_group_league_teams_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."group_league_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_fixtures" ADD CONSTRAINT "group_league_fixtures_away_team_id_group_league_teams_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "public"."group_league_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_members" ADD CONSTRAINT "group_league_members_league_id_group_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."group_leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_members" ADD CONSTRAINT "group_league_members_team_id_group_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."group_league_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_members" ADD CONSTRAINT "group_league_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_scorers" ADD CONSTRAINT "group_league_scorers_fixture_id_group_league_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."group_league_fixtures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_scorers" ADD CONSTRAINT "group_league_scorers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_scorers" ADD CONSTRAINT "group_league_scorers_team_id_group_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."group_league_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_league_teams" ADD CONSTRAINT "group_league_teams_league_id_group_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."group_leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_leagues" ADD CONSTRAINT "group_leagues_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_leagues" ADD CONSTRAINT "group_leagues_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_game_idx" ON "chat_messages" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_messages_group_idx" ON "chat_messages" USING btree ("group_id","created_at");--> statement-breakpoint
CREATE INDEX "game_player_stats_user_idx" ON "game_player_stats" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "share_links_target_uq" ON "share_links" USING btree ("kind","target_id","grants_join");--> statement-breakpoint
CREATE INDEX "share_links_created_by_idx" ON "share_links" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "group_league_fixtures_league_idx" ON "group_league_fixtures" USING btree ("league_id","round");--> statement-breakpoint
CREATE INDEX "group_league_members_team_idx" ON "group_league_members" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "group_league_teams_league_idx" ON "group_league_teams" USING btree ("league_id");--> statement-breakpoint
CREATE UNIQUE INDEX "group_league_teams_name_uq" ON "group_league_teams" USING btree ("league_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "group_leagues_group_uq" ON "group_leagues" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" USING btree ("user_id") WHERE read_at is null;