-- Full rollback of the v1 schema (pre-release: migrations are squashed, so "down" = drop everything we own).
DROP SCHEMA IF EXISTS drizzle CASCADE;
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
