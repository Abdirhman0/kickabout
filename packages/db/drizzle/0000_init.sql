CREATE TYPE "public"."am_match_status" AS ENUM('awaiting_pitch', 'confirmed', 'cancelled', 'completed');--> statement-breakpoint
CREATE TYPE "public"."availability_status" AS ENUM('going', 'not_going');--> statement-breakpoint
CREATE TYPE "public"."block_reason" AS ENUM('phone_booking', 'maintenance', 'private_event', 'other');--> statement-breakpoint
CREATE TYPE "public"."budget_pool" AS ENUM('auto_reference', 'auto_live', 'manual');--> statement-breakpoint
CREATE TYPE "public"."career_source" AS ENUM('wikidata', 'provider');--> statement-breakpoint
CREATE TYPE "public"."challenge_status" AS ENUM('pending', 'accepted', 'declined', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."fixture_event_type" AS ENUM('goal', 'card', 'subst', 'var');--> statement-breakpoint
CREATE TYPE "public"."fixture_source" AS ENUM('live', 'replay', 'historic');--> statement-breakpoint
CREATE TYPE "public"."fixture_status" AS ENUM('NS', '1H', 'HT', '2H', 'ET', 'BT', 'P', 'FT', 'AET', 'PEN', 'SUSP', 'INT', 'PST', 'CANC', 'ABD', 'AWD', 'WO', 'LIVE');--> statement-breakpoint
CREATE TYPE "public"."follow_entity_type" AS ENUM('team', 'league', 'player', 'fixture');--> statement-breakpoint
CREATE TYPE "public"."geo_precision" AS ENUM('venue', 'city', 'country');--> statement-breakpoint
CREATE TYPE "public"."join_request_status" AS ENUM('pending', 'accepted', 'declined', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."league_kind" AS ENUM('league', 'cup', 'international');--> statement-breakpoint
CREATE TYPE "public"."match_format" AS ENUM('F5', 'F6', 'F7', 'F8', 'F11');--> statement-breakpoint
CREATE TYPE "public"."member_role" AS ENUM('leader', 'member');--> statement-breakpoint
CREATE TYPE "public"."open_slot_status" AS ENUM('open', 'filled', 'closed');--> statement-breakpoint
CREATE TYPE "public"."pitch_surface" AS ENUM('artificial', 'grass', 'indoor_hard');--> statement-breakpoint
CREATE TYPE "public"."player_position" AS ENUM('GK', 'DF', 'MF', 'FW', 'UNK');--> statement-breakpoint
CREATE TYPE "public"."position_hint" AS ENUM('GK', 'DF', 'MF', 'FW', 'ANY');--> statement-breakpoint
CREATE TYPE "public"."recurring_status" AS ENUM('active', 'paused', 'ended');--> statement-breakpoint
CREATE TYPE "public"."replay_kind" AS ENUM('recorded', 'historical');--> statement-breakpoint
CREATE TYPE "public"."replay_status" AS ENUM('running', 'stopped', 'finished', 'failed');--> statement-breakpoint
CREATE TYPE "public"."reservation_status" AS ENUM('requested', 'confirmed', 'declined', 'cancelled', 'expired', 'no_show', 'completed');--> statement-breakpoint
CREATE TYPE "public"."showcase_status" AS ENUM('scheduled', 'active', 'done', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."sim_clip_status" AS ENUM('queued', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."sim_moment_kind" AS ENUM('goal', 'shot', 'chance', 'highlight', 'freeze_frame');--> statement-breakpoint
CREATE TYPE "public"."sim_provider" AS ENUM('skillcorner', 'metrica', 'pff', 'statsbomb');--> statement-breakpoint
CREATE TYPE "public"."slot_application_status" AS ENUM('pending', 'accepted', 'declined', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."team_side" AS ENUM('home', 'away', 'none');--> statement-breakpoint
CREATE TYPE "public"."user_locale" AS ENUM('en', 'tr', 'ar');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('player', 'owner', 'admin');--> statement-breakpoint
CREATE TYPE "public"."xref_entity_type" AS ENUM('team', 'league', 'player', 'venue', 'fixture');--> statement-breakpoint
CREATE TYPE "public"."xref_provider" AS ENUM('apifootball', 'footballdata', 'wikidata', 'skillcorner', 'metrica', 'pff', 'statsbomb');--> statement-breakpoint
CREATE TABLE "api_budget_ledger" (
	"day" date NOT NULL,
	"pool" "budget_pool" NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"limit_" integer NOT NULL,
	"exhausted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "api_budget_ledger_day_pool_pk" PRIMARY KEY("day","pool")
);
--> statement-breakpoint
CREATE TABLE "api_calls_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"pool" "budget_pool" NOT NULL,
	"provider" text NOT NULL,
	"endpoint" text NOT NULL,
	"params" jsonb NOT NULL,
	"status" integer,
	"remaining_header" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coach_career" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"start_year" integer,
	"end_year" integer
);
--> statement-breakpoint
CREATE TABLE "coaches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wikidata_qid" text,
	"full_name" text NOT NULL,
	"nationality_country_id" uuid,
	CONSTRAINT "coaches_wikidata_qid_unique" UNIQUE("wikidata_qid")
);
--> statement-breakpoint
CREATE TABLE "countries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"iso2" char(2) NOT NULL,
	"name" text NOT NULL,
	"wikidata_qid" text,
	"centroid" "geography",
	CONSTRAINT "countries_iso2_unique" UNIQUE("iso2"),
	CONSTRAINT "countries_wikidata_qid_unique" UNIQUE("wikidata_qid")
);
--> statement-breakpoint
CREATE TABLE "entity_xref" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "xref_provider" NOT NULL,
	"provider_id" text NOT NULL,
	"entity_type" "xref_entity_type" NOT NULL,
	"entity_id" uuid NOT NULL,
	"confidence" real DEFAULT 1 NOT NULL,
	"is_manual" boolean DEFAULT false NOT NULL,
	CONSTRAINT "entity_xref_provider_uq" UNIQUE("provider","provider_id","entity_type")
);
--> statement-breakpoint
CREATE TABLE "fixture_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fixture_id" uuid NOT NULL,
	"minute" integer NOT NULL,
	"extra" integer,
	"team_id" uuid NOT NULL,
	"player_id" uuid,
	"assist_player_id" uuid,
	"player_name" text,
	"assist_name" text,
	"type" "fixture_event_type" NOT NULL,
	"detail" text NOT NULL,
	"comments" text,
	"dedupe_key" text NOT NULL,
	CONSTRAINT "fixture_events_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "fixture_lineups" (
	"fixture_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"formation" text,
	"coach_id" uuid,
	"coach_name" text,
	"players" jsonb NOT NULL,
	CONSTRAINT "fixture_lineups_fixture_id_team_id_pk" PRIMARY KEY("fixture_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "fixture_stat_samples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fixture_id" uuid NOT NULL,
	"sampled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fixture_stats" (
	"fixture_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value_num" real,
	"value_text" text,
	CONSTRAINT "fixture_stats_fixture_id_team_id_key_pk" PRIMARY KEY("fixture_id","team_id","key")
);
--> statement-breakpoint
CREATE TABLE "fixtures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"af_fixture_id" integer,
	"source" "fixture_source" DEFAULT 'live' NOT NULL,
	"replay_run_id" uuid,
	"league_id" uuid NOT NULL,
	"season" integer NOT NULL,
	"round" text,
	"kickoff_utc" timestamp with time zone NOT NULL,
	"status" "fixture_status" DEFAULT 'NS' NOT NULL,
	"elapsed" integer,
	"home_team_id" uuid NOT NULL,
	"away_team_id" uuid NOT NULL,
	"home_goals" integer,
	"away_goals" integer,
	"venue_id" uuid,
	"geom" "geography",
	"geo_precision" "geo_precision",
	"seq" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixtures_af_source_run_uq" UNIQUE NULLS NOT DISTINCT("af_fixture_id","source","replay_run_id")
);
--> statement-breakpoint
CREATE TABLE "ingest_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"endpoint" text NOT NULL,
	"params" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"http_status" integer NOT NULL,
	"body" jsonb,
	"calls" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_teams" (
	"league_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"season" integer NOT NULL,
	CONSTRAINT "league_teams_league_id_team_id_season_pk" PRIMARY KEY("league_id","team_id","season")
);
--> statement-breakpoint
CREATE TABLE "leagues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wikidata_qid" text,
	"af_league_id" integer,
	"fd_code" text,
	"name" text NOT NULL,
	"short_name" text,
	"country_id" uuid,
	"kind" "league_kind" DEFAULT 'league' NOT NULL,
	"tier" integer,
	"logo_key" text,
	CONSTRAINT "leagues_wikidata_qid_unique" UNIQUE("wikidata_qid"),
	CONSTRAINT "leagues_af_league_id_unique" UNIQUE("af_league_id")
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"stream" text,
	"channel" text,
	"envelope" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "player_career" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"start_year" integer,
	"end_year" integer,
	"apps" integer,
	"goals" integer,
	"source" "career_source" DEFAULT 'wikidata' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wikidata_qid" text,
	"af_player_id" integer,
	"full_name" text NOT NULL,
	"known_as" text NOT NULL,
	"birth_date" date,
	"nationality_country_id" uuid,
	"position" "player_position" DEFAULT 'UNK' NOT NULL,
	"height_cm" integer,
	"current_team_id" uuid,
	"notability" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "players_wikidata_qid_unique" UNIQUE("wikidata_qid"),
	CONSTRAINT "players_af_player_id_unique" UNIQUE("af_player_id")
);
--> statement-breakpoint
CREATE TABLE "replay_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "replay_kind" NOT NULL,
	"source_date" date NOT NULL,
	"speed" real DEFAULT 6 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	"status" "replay_status" DEFAULT 'running' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "showcase_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"start_utc" timestamp with time zone NOT NULL,
	"duration_min" integer DEFAULT 15 NOT NULL,
	"reserve_calls" integer NOT NULL,
	"used_calls" integer DEFAULT 0 NOT NULL,
	"status" "showcase_status" DEFAULT 'scheduled' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wikidata_qid" text,
	"af_team_id" integer,
	"name" text NOT NULL,
	"short_name" varchar(4) NOT NULL,
	"country_id" uuid,
	"founded" integer,
	"is_national" boolean DEFAULT false NOT NULL,
	"venue_id" uuid,
	"logo_key" text,
	"primary_color" char(7),
	"secondary_color" char(7),
	"notability" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "teams_wikidata_qid_unique" UNIQUE("wikidata_qid"),
	CONSTRAINT "teams_af_team_id_unique" UNIQUE("af_team_id")
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wikidata_qid" text,
	"af_venue_id" integer,
	"name" text NOT NULL,
	"city" text,
	"capacity" integer,
	"geom" "geography",
	"model_key" text,
	CONSTRAINT "venues_wikidata_qid_unique" UNIQUE("wikidata_qid"),
	CONSTRAINT "venues_af_venue_id_unique" UNIQUE("af_venue_id")
);
--> statement-breakpoint
CREATE TABLE "follows" (
	"user_id" uuid NOT NULL,
	"entity_type" "follow_entity_type" NOT NULL,
	"entity_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "follows_user_id_entity_type_entity_id_pk" PRIMARY KEY("user_id","entity_type","entity_id")
);
--> statement-breakpoint
CREATE TABLE "notification_prefs" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"goals" boolean DEFAULT true NOT NULL,
	"kickoff" boolean DEFAULT false NOT NULL,
	"play_updates" boolean DEFAULT true NOT NULL,
	"replay_notifications" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" "citext" NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" text NOT NULL,
	"locale" "user_locale" DEFAULT 'en' NOT NULL,
	"role" "user_role" DEFAULT 'player' NOT NULL,
	"home_geom" "geography",
	"home_label" text,
	"available_as_guest" boolean DEFAULT false NOT NULL,
	"guest_radius_km" integer DEFAULT 10 NOT NULL,
	"birth_year" integer,
	"pref_globe" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "sim_clips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"moment_id" uuid NOT NULL,
	"status" "sim_clip_status" DEFAULT 'queued' NOT NULL,
	"fps" integer DEFAULT 25 NOT NULL,
	"frame_count" integer,
	"object_key" text,
	"error" text,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "sim_clips_moment_id_unique" UNIQUE("moment_id")
);
--> statement-breakpoint
CREATE TABLE "sim_moments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"kind" "sim_moment_kind" NOT NULL,
	"period" integer NOT NULL,
	"t_start_ms" integer NOT NULL,
	"t_end_ms" integer NOT NULL,
	"label" text NOT NULL,
	"team_side" "team_side" DEFAULT 'none' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sim_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "sim_provider" NOT NULL,
	"provider_match_id" text NOT NULL,
	"title" text NOT NULL,
	"home_name" text NOT NULL,
	"away_name" text NOT NULL,
	"match_date" date,
	"fps" integer NOT NULL,
	"has_events" boolean DEFAULT false NOT NULL,
	"license_note" text NOT NULL,
	"fixture_id" uuid,
	CONSTRAINT "sim_sources_provider_uq" UNIQUE("provider","provider_match_id")
);
--> statement-breakpoint
CREATE TABLE "am_availability" (
	"match_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"status" "availability_status" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "am_availability_match_id_user_id_pk" PRIMARY KEY("match_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "am_blocks" (
	"team_id" uuid NOT NULL,
	"blocked_team_id" uuid NOT NULL,
	CONSTRAINT "am_blocks_team_id_blocked_team_id_pk" PRIMARY KEY("team_id","blocked_team_id")
);
--> statement-breakpoint
CREATE TABLE "am_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_team_id" uuid NOT NULL,
	"to_team_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"slot_start" timestamp with time zone NOT NULL,
	"slot_end" timestamp with time zone NOT NULL,
	"format" "match_format" NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"status" "challenge_status" DEFAULT 'pending' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "am_join_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "join_request_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "am_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"challenge_id" uuid,
	"home_team_id" uuid NOT NULL,
	"away_team_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"format" "match_format" DEFAULT 'F7' NOT NULL,
	"slot_start" timestamp with time zone NOT NULL,
	"slot_end" timestamp with time zone NOT NULL,
	"status" "am_match_status" DEFAULT 'awaiting_pitch' NOT NULL,
	"reservation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "am_matches_challenge_id_unique" UNIQUE("challenge_id")
);
--> statement-breakpoint
CREATE TABLE "am_open_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"needed" integer NOT NULL,
	"position_hint" "position_hint" DEFAULT 'ANY' NOT NULL,
	"status" "open_slot_status" DEFAULT 'open' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "am_slot_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"open_slot_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "slot_application_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "am_slot_applications_uq" UNIQUE("open_slot_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "am_team_members" (
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "member_role" DEFAULT 'member' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "am_team_members_team_id_user_id_pk" PRIMARY KEY("team_id","user_id"),
	CONSTRAINT "am_team_members_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "am_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"short_code" varchar(4) NOT NULL,
	"crest_seed" integer NOT NULL,
	"leader_user_id" uuid,
	"home_geom" "geography" NOT NULL,
	"home_label" text NOT NULL,
	"preferred_format" "match_format" DEFAULT 'F7' NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"invite_code" char(8) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	CONSTRAINT "am_teams_invite_code_unique" UNIQUE("invite_code")
);
--> statement-breakpoint
CREATE TABLE "pitch_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"field_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"reason" "block_reason" DEFAULT 'phone_booking' NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "pitch_deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"field_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"discount_pct" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_discount_ck" CHECK ("pitch_deals"."discount_pct" between 5 and 70)
);
--> statement-breakpoint
CREATE TABLE "pitch_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pitch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"format" "match_format" NOT NULL,
	"surface" "pitch_surface" DEFAULT 'artificial' NOT NULL,
	"indoor" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pitch_recurring" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"field_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"start_time" time NOT NULL,
	"duration_min" integer NOT NULL,
	"label" text NOT NULL,
	"contact_note" text,
	"from_date" date NOT NULL,
	"to_date" date,
	"status" "recurring_status" DEFAULT 'active' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pitch_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"field_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"requester_user_id" uuid,
	"am_team_id" uuid,
	"am_match_id" uuid,
	"status" "reservation_status" DEFAULT 'requested' NOT NULL,
	"quoted_price_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"contact_note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pitch_schedule_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"field_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"open_time" time NOT NULL,
	"close_time" time NOT NULL,
	"slot_minutes" integer DEFAULT 60 NOT NULL,
	"price_minor" bigint NOT NULL,
	"peak" boolean DEFAULT false NOT NULL,
	CONSTRAINT "rule_weekday_ck" CHECK ("pitch_schedule_rules"."weekday" between 0 and 6),
	CONSTRAINT "rule_slot_minutes_ck" CHECK ("pitch_schedule_rules"."slot_minutes" in (60, 90))
);
--> statement-breakpoint
CREATE TABLE "pitches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"geom" "geography" NOT NULL,
	"address_text" text DEFAULT '' NOT NULL,
	"area_label" text DEFAULT '' NOT NULL,
	"phone" text,
	"whatsapp" text,
	"payment_methods" text[] DEFAULT '{}'::text[] NOT NULL,
	"amenities" text[] DEFAULT '{}'::text[] NOT NULL,
	"timezone" text NOT NULL,
	"currency" char(3) NOT NULL,
	"is_claimed" boolean DEFAULT false NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reporter_user_id" uuid,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_demand_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"geom" "geography" NOT NULL,
	"radius_km" real NOT NULL,
	"wanted_date" date NOT NULL,
	"wanted_start" time,
	"format" "match_format",
	"result_pitch_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"had_free_slot" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coach_career" ADD CONSTRAINT "coach_career_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_career" ADD CONSTRAINT "coach_career_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaches" ADD CONSTRAINT "coaches_nationality_country_id_countries_id_fk" FOREIGN KEY ("nationality_country_id") REFERENCES "public"."countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_events" ADD CONSTRAINT "fixture_events_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_events" ADD CONSTRAINT "fixture_events_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_events" ADD CONSTRAINT "fixture_events_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_events" ADD CONSTRAINT "fixture_events_assist_player_id_players_id_fk" FOREIGN KEY ("assist_player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_lineups" ADD CONSTRAINT "fixture_lineups_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_lineups" ADD CONSTRAINT "fixture_lineups_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_lineups" ADD CONSTRAINT "fixture_lineups_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_stat_samples" ADD CONSTRAINT "fixture_stat_samples_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_stats" ADD CONSTRAINT "fixture_stats_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_stats" ADD CONSTRAINT "fixture_stats_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_replay_run_id_replay_runs_id_fk" FOREIGN KEY ("replay_run_id") REFERENCES "public"."replay_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_home_team_id_teams_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_away_team_id_teams_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_teams" ADD CONSTRAINT "league_teams_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_teams" ADD CONSTRAINT "league_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_career" ADD CONSTRAINT "player_career_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_career" ADD CONSTRAINT "player_career_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_nationality_country_id_countries_id_fk" FOREIGN KEY ("nationality_country_id") REFERENCES "public"."countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_current_team_id_teams_id_fk" FOREIGN KEY ("current_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD CONSTRAINT "notification_prefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sim_clips" ADD CONSTRAINT "sim_clips_moment_id_sim_moments_id_fk" FOREIGN KEY ("moment_id") REFERENCES "public"."sim_moments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sim_clips" ADD CONSTRAINT "sim_clips_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sim_moments" ADD CONSTRAINT "sim_moments_source_id_sim_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sim_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sim_sources" ADD CONSTRAINT "sim_sources_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_availability" ADD CONSTRAINT "am_availability_match_id_am_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."am_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_availability" ADD CONSTRAINT "am_availability_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_availability" ADD CONSTRAINT "am_availability_team_id_am_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_blocks" ADD CONSTRAINT "am_blocks_team_id_am_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_blocks" ADD CONSTRAINT "am_blocks_blocked_team_id_am_teams_id_fk" FOREIGN KEY ("blocked_team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_challenges" ADD CONSTRAINT "am_challenges_from_team_id_am_teams_id_fk" FOREIGN KEY ("from_team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_challenges" ADD CONSTRAINT "am_challenges_to_team_id_am_teams_id_fk" FOREIGN KEY ("to_team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_challenges" ADD CONSTRAINT "am_challenges_field_id_pitch_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_challenges" ADD CONSTRAINT "am_challenges_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_join_requests" ADD CONSTRAINT "am_join_requests_team_id_am_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_join_requests" ADD CONSTRAINT "am_join_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_matches" ADD CONSTRAINT "am_matches_challenge_id_am_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."am_challenges"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_matches" ADD CONSTRAINT "am_matches_home_team_id_am_teams_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_matches" ADD CONSTRAINT "am_matches_away_team_id_am_teams_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_matches" ADD CONSTRAINT "am_matches_field_id_pitch_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_matches" ADD CONSTRAINT "am_matches_reservation_id_pitch_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."pitch_reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_open_slots" ADD CONSTRAINT "am_open_slots_match_id_am_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."am_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_open_slots" ADD CONSTRAINT "am_open_slots_team_id_am_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_slot_applications" ADD CONSTRAINT "am_slot_applications_open_slot_id_am_open_slots_id_fk" FOREIGN KEY ("open_slot_id") REFERENCES "public"."am_open_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_slot_applications" ADD CONSTRAINT "am_slot_applications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_team_members" ADD CONSTRAINT "am_team_members_team_id_am_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."am_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_team_members" ADD CONSTRAINT "am_team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "am_teams" ADD CONSTRAINT "am_teams_leader_user_id_users_id_fk" FOREIGN KEY ("leader_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_blocks" ADD CONSTRAINT "pitch_blocks_field_id_pitch_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_deals" ADD CONSTRAINT "pitch_deals_field_id_pitch_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_fields" ADD CONSTRAINT "pitch_fields_pitch_id_pitches_id_fk" FOREIGN KEY ("pitch_id") REFERENCES "public"."pitches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_recurring" ADD CONSTRAINT "pitch_recurring_field_id_pitch_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_reservations" ADD CONSTRAINT "pitch_reservations_field_id_pitch_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_reservations" ADD CONSTRAINT "pitch_reservations_requester_user_id_users_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_reservations" ADD CONSTRAINT "pitch_reservations_am_team_id_am_teams_id_fk" FOREIGN KEY ("am_team_id") REFERENCES "public"."am_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitch_schedule_rules" ADD CONSTRAINT "pitch_schedule_rules_field_id_pitch_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."pitch_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitches" ADD CONSTRAINT "pitches_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_user_id_users_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coach_career_team_idx" ON "coach_career" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "entity_xref_entity_idx" ON "entity_xref" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "fixture_events_fixture_idx" ON "fixture_events" USING btree ("fixture_id");--> statement-breakpoint
CREATE INDEX "fixture_stat_samples_fixture_idx" ON "fixture_stat_samples" USING btree ("fixture_id","sampled_at");--> statement-breakpoint
CREATE INDEX "fixtures_kickoff_idx" ON "fixtures" USING btree ("kickoff_utc");--> statement-breakpoint
CREATE INDEX "fixtures_status_idx" ON "fixtures" USING btree ("status");--> statement-breakpoint
CREATE INDEX "ingest_snapshots_fetched_idx" ON "ingest_snapshots" USING btree ("fetched_at");--> statement-breakpoint
CREATE INDEX "outbox_unpublished_idx" ON "outbox" USING btree ("id") WHERE published_at IS NULL;--> statement-breakpoint
CREATE INDEX "player_career_player_idx" ON "player_career" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "player_career_team_idx" ON "player_career" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "players_current_team_idx" ON "players" USING btree ("current_team_id");--> statement-breakpoint
CREATE INDEX "teams_country_idx" ON "teams" USING btree ("country_id");--> statement-breakpoint
CREATE INDEX "follows_entity_idx" ON "follows" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sim_moments_source_idx" ON "sim_moments" USING btree ("source_id","sort");--> statement-breakpoint
CREATE INDEX "am_challenges_to_idx" ON "am_challenges" USING btree ("to_team_id","status");--> statement-breakpoint
CREATE INDEX "am_challenges_from_idx" ON "am_challenges" USING btree ("from_team_id","created_at");--> statement-breakpoint
CREATE INDEX "pitch_blocks_field_idx" ON "pitch_blocks" USING btree ("field_id","start_at");--> statement-breakpoint
CREATE INDEX "pitch_reservations_field_idx" ON "pitch_reservations" USING btree ("field_id","start_at");--> statement-breakpoint
CREATE INDEX "pitch_reservations_status_idx" ON "pitch_reservations" USING btree ("status","expires_at");