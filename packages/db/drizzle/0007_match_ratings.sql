CREATE TABLE "game_match_ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"rater_user_id" uuid NOT NULL,
	"target_user_id" uuid NOT NULL,
	"value" numeric(3, 1) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_match_ratings_uq" UNIQUE("game_id","rater_user_id","target_user_id"),
	CONSTRAINT "game_match_ratings_value_ck" CHECK ("game_match_ratings"."value" between 1 and 10 and ("game_match_ratings"."value" * 2) = floor("game_match_ratings"."value" * 2))
);
--> statement-breakpoint
ALTER TABLE "game_match_ratings" ADD CONSTRAINT "game_match_ratings_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_match_ratings" ADD CONSTRAINT "game_match_ratings_rater_user_id_users_id_fk" FOREIGN KEY ("rater_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_match_ratings" ADD CONSTRAINT "game_match_ratings_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_match_ratings_target_idx" ON "game_match_ratings" USING btree ("target_user_id");