# Progress (mirrors PLAN §16)

Legend: [x] done & verified · [~] in progress · [ ] not started

## Phase 1 — Foundation
- [x] Monorepo (pnpm workspaces, Turborepo, TS configs, ESLint flat + Prettier)
- [x] `infra/docker-compose.yml` data services (postgres/postgis, redis, meilisearch, minio + bootstrap) healthy; app services defined under profile `apps`
- [x] Service skeletons with `/healthz` + `/readyz` (api, realtime, ingest, notify, index)
- [x] `packages/design-tokens` → tokens.css + tokens.ts; contrast check passes
- [x] `packages/i18n` (en/tr/ar, parity test); `packages/contracts` (envelope, errors, ws, DTOs)
- [x] Web shell: top bar, tabs, routing (all §11.1 routes), locale switch with RTL, self-hosted fonts
- [x] ESLint rule forbidding provider hostnames outside `packages/providers/src/http` (verified it fires)
- [ ] Accept: full `docker compose --profile apps up` healthy (verified at integration)

## Phase 2 — Database & auth
- [x] Drizzle schema §7.1–7.6, extensions, EXCLUDE constraint
- [x] Auth endpoints, sessions, rate limits, `GET/PATCH/DELETE /me`, `GET /me/export`
- [x] Outbox table + publisher (`packages/db/src/outbox.ts`)
- [x] Accept: migration up/down on empty DB; auth e2e (register/login/logout); exclusion constraint test

## Phase 3 — Providers, budget, probe — live workstream
## Phase 4 — Ingest worker & realtime — live workstream
## Phase 5 — Knowledge graph ETL & entity pages data — graph workstream
## Phase 6 — Search — graph workstream
## Phase 7 — Live UI — live workstream
## Phase 8 — Explore graph UI — graph workstream
## Phase 9 — Simulation worker & replay player — sim workstream
## Phase 10 — Play module & Owner Console — play workstream
## Phase 11 — Seed, polish, demo hardening — integration
