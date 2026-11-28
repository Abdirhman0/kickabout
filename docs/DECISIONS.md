# Decisions & VERIFY log

Every VERIFY result and every deviation from `docs/PLAN.md`, with the reason. Append-only; one section per workstream.

## Foundation (Phases 1–2)

| # | Topic | Decision | Reason |
|---|---|---|---|
| F1 | Repo root | The project folder (`fc12/`) *is* the `pitchworld/` root from §5. | Working directory given by the operator. |
| F2 | pnpm / Node | pnpm **11.10** (installed) instead of 9; Node 24 locally, `node:22-slim` in Docker. | pnpm 9 not installed; 11 is workspace-compatible. Node 22 LTS kept for runtime images. |
| F3 | TypeScript / tooling versions | TS 5.9 (plan: 5.x; TS 7 native port skipped), Vite 6.4, Vitest 3.2, ESLint 9 flat config (ESLint 10 skipped for typescript-eslint compatibility), sigma 3. | Plan pins majors; latest majors would break the stack. |
| F4 | Object storage image | `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (community MinIO build, includes `mc`). | `minio/minio` and `minio/mc` are no longer published on Docker Hub (pull access denied) and quay.io requires auth. |
| F5 | MinIO access key | `S3_ACCESS_KEY=pwadmin` (plan: `pw`). | MinIO refuses root users shorter than 3 characters. |
| F6 | geography columns | Declared as `geography` (SRID 4326 is the geography default) instead of `geography(Point,4326)`; values are always written as `SRID=4326;POINT(..)`. | drizzle-kit quotes parameterised custom types (`"geography(Point,4326)"`), which Postgres rejects. |
| F7 | Migrations | One squashed drizzle migration + `sql/pre.sql` (extensions) + `sql/post.sql` (EXCLUDE constraint, GiST indexes, circular FK). "Down" = `sql/down.sql` (drop schema). | drizzle-kit has no down migrations and cannot express EXCLUDE constraints. Pre-release, so squashing is safe. Verified: up → down → up on an empty DB (test `packages/db/test/db.test.ts`). |
| F8 | Extra columns | `users.pref_globe`, `notification_prefs.replay_notifications`, `fixture_events.player_name/assist_name`, `fixture_lineups.coach_name`, `teams.notability`, `am_teams.deleted_at` (soft delete), `am_matches.format`, `pitches.area_label`, `sim_clips.requested_by`, `api_budget_ledger.exhausted`, `replay_status` enum. | Needed by spec'd behaviour (globe preference, replay notification opt-in, scorer names before player matching, soft delete, notify requester, exhaustion state) but missing from §7. |
| F9 | Sessions | Cookie `pw_session` (httpOnly, SameSite=Lax, Secure when PUBLIC_BASE_URL is https) carries a random 256-bit token; `sessions.id` stores its SHA-256. argon2id m=19456,t=2,p=1 (OWASP baseline). Unknown-email logins verify against a real dummy hash. | A DB leak must not yield usable sessions; constant-cost login. |
| F10 | Internal packages | Source-first TypeScript (exports → `src/*.ts`), services executed with `tsx` (also in Docker). | Removes a build step per package; same code path dev/prod. |
| F11 | API mounting | Routes are mounted both bare (Caddy strips `/api`) and under `/api` (Vite dev proxy, tests). | One app works behind Caddy and in dev without rewrites. |
| F12 | Rate limits | `@fastify/rate-limit` with Redis store (shared across N api instances): auth 10/min/IP; writes 60/min/user via `writeLimit`. | §8.4. Verified by `apps/api/test/auth.test.ts`. |
| F13 | i18n layout | One JSON per namespace per locale in `packages/i18n/locales/{lng}/{ns}.json`; browser loads via `import.meta.glob`, servers via `@pw/i18n/node` `translate()`. Parity test fails on any missing tr/ar key. | Lets workstreams own namespaces without merge conflicts; guarantees en/tr/ar completeness. |
| F14 | Contrast | `pnpm --filter @pw/design-tokens contrast` checks all declared text pairs (AA 4.5:1; large/tertiary 3:1) and runs as part of the package build. All pass (lowest: text-lo on bg-1 4.08 — used only for tertiary/disabled text ≥ 13 px). | §12.2. |
| F15 | No provider key | `APIFOOTBALL_KEY` / `FOOTBALLDATA_KEY` are not available in this environment (API-Football returns 403 without a key). | See live workstream section for the probe result and the offline historical-replay fallback. |
