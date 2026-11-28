# Workstreams & conventions (read before writing code)

The plan lives in `docs/PLAN.md` (authoritative spec). The foundation (Phases 1–2) is done; work is split into
four parallel workstreams, each owning disjoint folders. **Do not edit files owned by another workstream.**
If you truly must touch a shared file, make the smallest additive change and mention it in your final report.

## Ownership

| Workstream | Owns |
|---|---|
| **live** (backend + frontend, Phases 3, 4, 7) | `packages/providers/**`, `apps/ingest-worker/**`, `apps/realtime/**`, `apps/notify-worker/**`, `apps/api/src/modules/{live,dev}/**`, `apps/web/src/features/{live,following,dev}/**`, `apps/web/public/sw.js`, `apps/web/scripts/gen-stadiums.ts`, `apps/web/public/stadiums/**`, `assets/stadiums/**`, `data/seed/historical/**`, i18n namespaces `live`, `dev`, `notify` |
| **graph** (Phases 5, 6, 8) | `apps/graph-builder/**`, `apps/index-worker/**`, `apps/api/src/modules/{reference,search,graph}/**`, `apps/web/src/features/{explore,entities,search}/**`, `data/seed/{synonyms.json,xref_overrides.json}`, `docs/xref_review.csv`, `packages/contracts/src/{reference,graph,search}.ts`, i18n `explore`, `entities`, `search` |
| **sim** (Phase 9) | `apps/sim-worker/**` (Python), `apps/api/src/modules/sim/**`, `packages/ui/src/replay/**`, `apps/web/src/features/moments/**`, `packages/contracts/src/sim.ts`, i18n `sim` |
| **play** (Phase 10 + seed) | `apps/api/src/modules/{play,owner}/**`, `apps/web/src/features/{play,owner}/**`, `packages/db/src/seed/**`, `data/seed/{demo-users.json,…play seed}`, `packages/contracts/src/{play,owner}.ts`, i18n `play`, `owner` |

Shared (foundation-owned; additive edits only): `packages/db/src/schema/**`, `packages/contracts/src/{index,envelope,errors,ws,auth,live,dev,notify,money}.ts`,
`apps/api/src/{app,jobs,main}.ts`, `apps/api/src/lib/**`, `apps/api/src/modules/index.ts`, `apps/web/src/{router,main}.tsx`, `apps/web/src/shell/**`, `apps/web/src/lib/**`, `packages/ui/src/{primitives,crest,scorebug,index}.ts*`, `infra/**`.

## Conventions

- **Language/strictness:** TS `strict` + `noUncheckedIndexedAccess`. Internal packages are source-first (exports point at `src/*.ts`, no build step). Services run with `tsx`. Use `.ts` extensions in relative imports.
- **Validation:** every request body/query/param is parsed with Zod (`apps/api/src/lib/http.ts` → `body()`, `query()`, `params()`). Throw `err(code, message)` from `@pw/contracts`; the error handler renders `{error:{code,message,details?}}`. Postgres exclusion violations (23P01) auto-map to `SLOT_TAKEN`.
- **Auth in routes:** `requireUser(req)`, `requireRole(req, "owner", "admin")` from `apps/api/src/lib/session.ts`. Writes use `{ config: writeLimit }`.
- **Module shape:** `export default async function (app, deps)`; routes are declared without `/api` (they are mounted twice: bare and under `/api`). Periodic jobs: export a `Job[]` and append it in `modules/index.ts` (play already wired via `modules/play/jobs.ts`).
- **Events:** state change + outbox rows in ONE transaction (`enqueueOutbox`, `bumpFixtureSeq`, `makeEnvelope` from `@pw/db`). Play/Owner writes call `emitPlay(tx, …)` (`apps/api/src/lib/events.ts`), which fans out `play.changed` to `rt:user:{id}` and inserts notifications. The api process runs the outbox publisher; the ingest worker runs its own.
- **Notifications:** payload `NotificationPayload` (contracts/notify.ts). `titleKey`/`bodyKey` are i18n keys WITH namespace, e.g. `play:notify.challengeReceived.title`, `notify:goal.title`. Toasts render them with `t(key, vars)`.
- **Realtime:** rooms `live`, `fixture:{uuid}`, `user`, `dev` (contracts/ws.ts). Web client: `realtime.subscribe(room, fn)` + `SeqTracker` (`apps/web/src/lib/ws.ts`).
- **i18n:** never hard-code UI text. Add keys to your own namespace files in `packages/i18n/locales/{en,tr,ar}/<ns>.json` — all three locales must have identical key sets (a parity test enforces it). Use CSS logical properties (`ms-*`, `me-*`, `ps-*`, `start-*`, `border-s`), never left/right. Scores/clocks always Latin digits (`dir="ltr"` on score clusters).
- **Design (§12):** dark "Floodlight" tokens only (Tailwind classes `bg-bg-0/1/2`, `border-line`, `text-text-hi/md/lo`, `bg-turf`, `text-live`, `text-goal`, `text-warn`, `text-info`). No gradients, glassmorphism, shadows, emoji icons, radii > 8 px, pill buttons. Lucide icons at 1.5 stroke. One accent per component. Use `@pw/ui` primitives (`Button`, `Chip`, `Panel`, `EmptyState`, `LoadingState`, `ErrorState`, `ReplayBadge`, `Scorebug`, `Crest`, `GeneratedCrest`, `Monogram`).
- **Providers:** no provider hostnames outside `packages/providers/src/http/**` (ESLint rule). All provider HTTP via `BudgetedClient`.
- **Tests:** Vitest. Integration tests use `createTestDb()` from `@pw/db/testing` (throwaway migrated database) and the API harness in `apps/api/test/harness.ts` (`createHarness`, `client`, `registerUser`). Give each test file its own Redis db index (`createHarness({ redisDb: N })`) — use the ranges below.
- **Seed data is fictional** (`is_demo = true`), no real business names.

## Local environment (shared Docker services, already running)

Postgres `localhost:5432` (pw/pw), Redis `localhost:6379` (32 dbs), Meilisearch `localhost:7700` (key in `.env`), MinIO `localhost:9000` (pwadmin/pwpwpwpw, bucket `pitchworld`).
Start them if needed: `cd infra && docker compose up -d postgres redis meilisearch minio minio-bootstrap`.

Each workstream uses its own dev database / Redis db / ports so parallel work never collides:

| Workstream | DATABASE_URL db name | Redis dbs (dev / tests) | api port | ws port | web port | other |
|---|---|---|---|---|---|---|
| live | `pw_live` | 1 / 16–19 | 3100 | 3101 | 5180 | ingest 3102, notify 3103 |
| graph | `pw_graph` | 2 / 20–23 | 3200 | – | 5280 | index-worker 3204, Meili index prefix `graph_` in tests |
| sim | `pw_sim` | 3 / 24–27 | 3300 | 3301 | 5380 | sim-worker 3305 |
| play | `pw_play` | 4 / 28–31 | 3400 | 3401 | 5480 | – |

In a git worktree: `pnpm install`, then `cp .env.example .env` and set `DATABASE_URL`, `REDIS_URL` (e.g. `redis://localhost:6379/1`), `PORT`, `WEB_PORT`, `DEV_API_TARGET`, `DEV_WS_TARGET` for your row. `pnpm db:migrate` creates + migrates the database.

Large raw data caches (Wikidata, tracking datasets) go to the **main checkout's** `data/raw/` (absolute path `C:/Users/GAMING/Desktop/LIFE_OS/04_PROJECTS/ACTIVE/fc12/data/raw`) via a `DATA_DIR` env var, so caches survive worktree cleanup.

## Definition of done for a workstream

`pnpm lint && pnpm typecheck && pnpm test` green in your worktree; your phase's acceptance checks (PLAN §16) verified with real commands; results and every deviation appended to `docs/DECISIONS.md` **under a heading for your workstream** (append-only, keep other sections intact); commit everything on your branch.
