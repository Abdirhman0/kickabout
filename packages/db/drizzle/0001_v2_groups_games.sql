CREATE TYPE "public"."game_format" AS ENUM('F5', 'F6', 'F7', 'F8', 'F11', 'any');--> statement-breakpoint
CREATE TYPE "public"."game_level" AS ENUM('casual', 'mixed', 'competitive');--> statement-breakpoint
CREATE TYPE "public"."game_player_status" AS ENUM('in', 'waitlist', 'requested', 'invited', 'declined', 'left', 'removed');--> statement-breakpoint
CREATE TYPE "public"."game_recurrence" AS ENUM('none', 'weekly');--> statement-breakpoint
CREATE TYPE "public"."game_side" AS ENUM('A', 'B');--> statement-breakpoint
CREATE TYPE "public"."game_status" AS ENUM('scheduled', 'full', 'cancelled', 'done');--> statement-breakpoint
CREATE TYPE "public"."game_type" AS ENUM('internal', 'vs_group', 'open');--> statement-breakpoint
CREATE TYPE "public"."group_kind" AS ENUM('casual', 'club');--> statement-breakpoint
CREATE TYPE "public"."group_role" AS ENUM('organizer', 'co_organizer', 'player');--> statement-breakpoint
CREATE TYPE "public"."play_visibility" AS ENUM('public', 'invite_only');--> statement-breakpoint
CREATE TABLE "game_players" (
	"game_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "game_player_status" NOT NULL,
	"side" "game_side",
	"position" "position_hint" DEFAULT 'ANY' NOT NULL,
	"self_level" smallint,
	"message" text DEFAULT '' NOT NULL,
	"added_by" uuid,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_players_game_id_user_id_pk" PRIMARY KEY("game_id","user_id"),
	CONSTRAINT "game_players_level_ck" CHECK ("game_players"."self_level" is null or "game_players"."self_level" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid,
	"opponent_group_id" uuid,
	"organizer_user_id" uuid,
	"title" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_min" integer DEFAULT 60 NOT NULL,
	"timezone" text NOT NULL,
	"pitch_field_id" uuid,
	"reservation_id" uuid,
	"geom" "geography" NOT NULL,
	"place_name" text NOT NULL,
	"format" "game_format" DEFAULT 'any' NOT NULL,
	"max_players" integer NOT NULL,
	"min_players" integer NOT NULL,
	"cost_per_player_minor" bigint,
	"currency" char(3),
	"level" "game_level" DEFAULT 'casual' NOT NULL,
	"type" "game_type" DEFAULT 'open' NOT NULL,
	"visibility" "play_visibility" DEFAULT 'public' NOT NULL,
	"status" "game_status" DEFAULT 'scheduled' NOT NULL,
	"recurrence" "game_recurrence" DEFAULT 'none' NOT NULL,
	"recurrence_until" date,
	"series_id" uuid,
	"next_created" boolean DEFAULT false NOT NULL,
	"split_seed" integer,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	CONSTRAINT "games_players_ck" CHECK ("games"."min_players" >= 2 and "games"."max_players" >= "games"."min_players" and "games"."max_players" <= 40),
	CONSTRAINT "games_duration_ck" CHECK ("games"."duration_min" between 15 and 360),
	CONSTRAINT "games_cost_ck" CHECK ("games"."cost_per_player_minor" is null or ("games"."cost_per_player_minor" >= 0 and "games"."currency" is not null))
);
--> statement-breakpoint
CREATE TABLE "group_join_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "join_request_status" DEFAULT 'pending' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone,
	"responded_by" uuid
);
--> statement-breakpoint
CREATE TABLE "group_members" (
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "group_role" DEFAULT 'player' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_members_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"short_code" varchar(4) NOT NULL,
	"crest_seed" integer NOT NULL,
	"home_geom" "geography" NOT NULL,
	"home_label" text NOT NULL,
	"visibility" "play_visibility" DEFAULT 'public' NOT NULL,
	"kind" "group_kind" DEFAULT 'casual' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"invite_code" char(8) NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	CONSTRAINT "groups_invite_code_unique" UNIQUE("invite_code")
);
--> statement-breakpoint
CREATE TABLE "player_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"preferred_positions" "position_hint"[] DEFAULT '{}'::position_hint[] NOT NULL,
	"self_level" smallint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_profiles_level_ck" CHECK ("player_profiles"."self_level" is null or "player_profiles"."self_level" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_opponent_group_id_groups_id_fk" FOREIGN KEY ("opponent_group_id") REFERENCES "public"."groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_organizer_user_id_users_id_fk" FOREIGN KEY ("organizer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_pitch_field_id_pitch_fields_id_fk" FOREIGN KEY ("pitch_field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_reservation_id_pitch_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."pitch_reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_join_requests" ADD CONSTRAINT "group_join_requests_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_join_requests" ADD CONSTRAINT "group_join_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_join_requests" ADD CONSTRAINT "group_join_requests_responded_by_users_id_fk" FOREIGN KEY ("responded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_players_user_idx" ON "game_players" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "games_geom_gix" ON "games" USING gist ("geom");--> statement-breakpoint
CREATE INDEX "games_starts_idx" ON "games" USING btree ("status","starts_at");--> statement-breakpoint
CREATE INDEX "games_group_idx" ON "games" USING btree ("group_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "group_join_requests_pending_uq" ON "group_join_requests" USING btree ("group_id","user_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "group_members_user_idx" ON "group_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "group_members_one_organizer" ON "group_members" USING btree ("group_id") WHERE role = 'organizer';--> statement-breakpoint
CREATE INDEX "groups_home_gix" ON "groups" USING gist ("home_geom");