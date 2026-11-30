ALTER TABLE "player_profiles" ADD COLUMN IF NOT EXISTS "goals_scored" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "player_ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"rater_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"game_id" uuid REFERENCES "games"("id") ON DELETE CASCADE,
	"pac" smallint NOT NULL,
	"sho" smallint NOT NULL,
	"pas" smallint NOT NULL,
	"dri" smallint NOT NULL,
	"def" smallint NOT NULL,
	"phy" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_ratings_not_self_ck" CHECK ("target_user_id" <> "rater_user_id"),
	CONSTRAINT "player_ratings_range_ck" CHECK ("pac" BETWEEN 40 AND 99 AND "sho" BETWEEN 40 AND 99 AND "pas" BETWEEN 40 AND 99 AND "dri" BETWEEN 40 AND 99 AND "def" BETWEEN 40 AND 99 AND "phy" BETWEEN 40 AND 99)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "player_ratings_target_idx" ON "player_ratings" USING btree ("target_user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "player_ratings_rater_target_game_uidx" ON "player_ratings" ("rater_user_id", "target_user_id", COALESCE("game_id", '00000000-0000-0000-0000-000000000000'::uuid));
