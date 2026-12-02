CREATE TYPE "public"."game_live_status" AS ENUM('live', 'finished');--> statement-breakpoint
CREATE TYPE "public"."game_need_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TYPE "public"."game_rsvp_answer" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TABLE "game_live" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"status" "game_live_status" DEFAULT 'live' NOT NULL,
	"started_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "game_live_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"side" "game_side" NOT NULL,
	"scorer_user_id" uuid,
	"assist_user_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_need_alerts" (
	"game_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_need_alerts_game_id_user_id_pk" PRIMARY KEY("game_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "game_needs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"created_by" uuid,
	"positions" "position_hint"[] DEFAULT '{}'::position_hint[] NOT NULL,
	"count" smallint DEFAULT 1 NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"status" "game_need_status" DEFAULT 'open' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"notified" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "game_needs_count_ck" CHECK ("game_needs"."count" between 1 and 10)
);
--> statement-breakpoint
CREATE TABLE "game_rsvps" (
	"game_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer" "game_rsvp_answer",
	"answered_at" timestamp with time zone,
	CONSTRAINT "game_rsvps_game_id_user_id_pk" PRIMARY KEY("game_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD COLUMN "weekly_rsvp" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "game_live" ADD CONSTRAINT "game_live_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_live" ADD CONSTRAINT "game_live_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_live_events" ADD CONSTRAINT "game_live_events_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_live_events" ADD CONSTRAINT "game_live_events_scorer_user_id_users_id_fk" FOREIGN KEY ("scorer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_live_events" ADD CONSTRAINT "game_live_events_assist_user_id_users_id_fk" FOREIGN KEY ("assist_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_live_events" ADD CONSTRAINT "game_live_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_need_alerts" ADD CONSTRAINT "game_need_alerts_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_need_alerts" ADD CONSTRAINT "game_need_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_needs" ADD CONSTRAINT "game_needs_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_needs" ADD CONSTRAINT "game_needs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_rsvps" ADD CONSTRAINT "game_rsvps_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_rsvps" ADD CONSTRAINT "game_rsvps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_live_events_game_idx" ON "game_live_events" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "game_need_alerts_user_idx" ON "game_need_alerts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "game_needs_one_open_uq" ON "game_needs" USING btree ("game_id") WHERE "game_needs"."status" = 'open';--> statement-breakpoint
CREATE INDEX "game_needs_open_idx" ON "game_needs" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "game_rsvps_user_idx" ON "game_rsvps" USING btree ("user_id");