-- Applied after drizzle migrations (idempotent). Things drizzle cannot express.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pitch_reservations_no_overlap') THEN
    ALTER TABLE pitch_reservations ADD CONSTRAINT pitch_reservations_no_overlap
      EXCLUDE USING gist (field_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)
      WHERE (status IN ('requested', 'confirmed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pitch_reservations_am_match_fk') THEN
    ALTER TABLE pitch_reservations ADD CONSTRAINT pitch_reservations_am_match_fk
      FOREIGN KEY (am_match_id) REFERENCES am_matches(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS pitches_geom_gix ON pitches USING gist (geom);
CREATE INDEX IF NOT EXISTS am_teams_geom_gix ON am_teams USING gist (home_geom);
CREATE INDEX IF NOT EXISTS users_home_gix ON users USING gist (home_geom);
CREATE INDEX IF NOT EXISTS venues_geom_gix ON venues USING gist (geom);
CREATE INDEX IF NOT EXISTS search_demand_geom_gix ON search_demand_log USING gist (geom);
CREATE INDEX IF NOT EXISTS teams_name_trgm ON teams USING gin (name gin_trgm_ops);
-- v2 Discover (featured lists): most notable players per nationality (active first) and clubs per country.
CREATE INDEX IF NOT EXISTS players_nat_notability_idx ON players (nationality_country_id, notability DESC);
CREATE INDEX IF NOT EXISTS players_active_notability_idx ON players (notability DESC) WHERE current_team_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS players_nat_active_notability_idx ON players (nationality_country_id, notability DESC) WHERE current_team_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS teams_country_notability_idx ON teams (country_id, notability DESC) WHERE wikidata_qid IS NOT NULL;
CREATE INDEX IF NOT EXISTS teams_notability_idx ON teams (notability DESC) WHERE wikidata_qid IS NOT NULL;
