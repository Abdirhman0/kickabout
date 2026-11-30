CREATE TYPE "public"."cup_member_role" AS ENUM('organizer', 'manager', 'captain');--> statement-breakpoint
CREATE TYPE "public"."cup_report_status" AS ENUM('pending', 'confirmed', 'rejected', 'superseded');--> statement-breakpoint
CREATE TABLE "cup_members" (
	"cup_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "cup_member_role" NOT NULL,
	"team_id" text,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cup_members_cup_id_user_id_pk" PRIMARY KEY("cup_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "cup_score_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cup_id" uuid NOT NULL,
	"match_id" text NOT NULL,
	"reported_by" uuid,
	"reporter_team_id" text,
	"home_goals" integer NOT NULL,
	"away_goals" integer NOT NULL,
	"home_pens" integer,
	"away_pens" integer,
	"status" "cup_report_status" DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"size" integer NOT NULL,
	"doc" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "cup_members" ADD CONSTRAINT "cup_members_cup_id_cups_id_fk" FOREIGN KEY ("cup_id") REFERENCES "public"."cups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cup_members" ADD CONSTRAINT "cup_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cup_score_reports" ADD CONSTRAINT "cup_score_reports_cup_id_cups_id_fk" FOREIGN KEY ("cup_id") REFERENCES "public"."cups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cup_score_reports" ADD CONSTRAINT "cup_score_reports_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cup_score_reports" ADD CONSTRAINT "cup_score_reports_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cups" ADD CONSTRAINT "cups_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cup_reports_cup_idx" ON "cup_score_reports" USING btree ("cup_id","status");--> statement-breakpoint
CREATE INDEX "cups_updated_idx" ON "cups" USING btree ("updated_at");