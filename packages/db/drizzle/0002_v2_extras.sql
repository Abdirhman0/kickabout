CREATE TYPE "public"."extras_cost_mode" AS ENUM('total', 'per_player');--> statement-breakpoint
CREATE TYPE "public"."extras_item_kind" AS ENUM('ball', 'bibs', 'cones', 'water', 'first_aid', 'pump', 'custom');--> statement-breakpoint
CREATE TYPE "public"."extras_poll_scope" AS ENUM('game', 'group');--> statement-breakpoint
CREATE TYPE "public"."extras_poll_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TABLE "extras_game_cost_payments" (
	"game_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"paid" boolean DEFAULT false NOT NULL,
	"marked_by" uuid,
	"paid_at" timestamp with time zone,
	CONSTRAINT "extras_game_cost_payments_game_id_user_id_pk" PRIMARY KEY("game_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "extras_game_costs" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"mode" "extras_cost_mode" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extras_cost_amount_ck" CHECK ("extras_game_costs"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "extras_game_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"kind" "extras_item_kind" NOT NULL,
	"label" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"claimed_by" uuid,
	"claimed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extras_item_qty_ck" CHECK ("extras_game_items"."quantity" between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "extras_layouts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"layout" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extras_poll_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"poll_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_min" integer,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extras_poll_votes" (
	"option_id" uuid NOT NULL,
	"poll_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extras_poll_votes_option_id_user_id_pk" PRIMARY KEY("option_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "extras_polls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "extras_poll_scope" NOT NULL,
	"scope_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"status" "extras_poll_status" DEFAULT 'open' NOT NULL,
	"winning_option_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "extras_game_cost_payments" ADD CONSTRAINT "extras_game_cost_payments_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_game_cost_payments" ADD CONSTRAINT "extras_game_cost_payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_game_cost_payments" ADD CONSTRAINT "extras_game_cost_payments_marked_by_users_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_game_costs" ADD CONSTRAINT "extras_game_costs_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_game_costs" ADD CONSTRAINT "extras_game_costs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_game_items" ADD CONSTRAINT "extras_game_items_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_game_items" ADD CONSTRAINT "extras_game_items_claimed_by_users_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_game_items" ADD CONSTRAINT "extras_game_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_layouts" ADD CONSTRAINT "extras_layouts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_poll_options" ADD CONSTRAINT "extras_poll_options_poll_id_extras_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "public"."extras_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_poll_votes" ADD CONSTRAINT "extras_poll_votes_option_id_extras_poll_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."extras_poll_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_poll_votes" ADD CONSTRAINT "extras_poll_votes_poll_id_extras_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "public"."extras_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_poll_votes" ADD CONSTRAINT "extras_poll_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extras_polls" ADD CONSTRAINT "extras_polls_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "extras_game_items_game_idx" ON "extras_game_items" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "extras_poll_options_poll_idx" ON "extras_poll_options" USING btree ("poll_id","position");--> statement-breakpoint
CREATE INDEX "extras_poll_votes_poll_idx" ON "extras_poll_votes" USING btree ("poll_id","user_id");--> statement-breakpoint
CREATE INDEX "extras_polls_scope_idx" ON "extras_polls" USING btree ("scope","scope_id","created_at");