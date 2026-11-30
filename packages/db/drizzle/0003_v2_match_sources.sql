ALTER TYPE "public"."xref_provider" ADD VALUE 'espn';--> statement-breakpoint
ALTER TYPE "public"."xref_provider" ADD VALUE 'thesportsdb';--> statement-breakpoint
ALTER TABLE "fixtures" DROP CONSTRAINT "fixtures_af_source_run_uq";--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "provider" "xref_provider";--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "provider_fixture_id" text;--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "status_long" text;--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "minute_label" text;--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "h2h" jsonb;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "competition_key" text;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "country_name" text;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "priority" integer;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "logo_url" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "logo_url" text;--> statement-breakpoint
CREATE UNIQUE INDEX "fixtures_af_source_run_uq" ON "fixtures" USING btree ("af_fixture_id","source",coalesce("replay_run_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "fixtures"."af_fixture_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "fixtures_provider_source_run_uq" ON "fixtures" USING btree ("provider","provider_fixture_id","source",coalesce("replay_run_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "fixtures"."provider_fixture_id" is not null;--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_competition_key_unique" UNIQUE("competition_key");