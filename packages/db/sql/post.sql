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
