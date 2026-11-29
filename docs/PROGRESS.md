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
- [~] Accept: all 7 app images build; api, 2× realtime, ingest, notify, index, sim-worker healthy + `/readyz` ok in Docker (2026-11-29). web + caddy pending the live-frontend merge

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
- [x] GlobeView (Cesium direct, code-split): LOD per §11.2, pooled overlays, goal glow, fly-to + drawer, palette handler, globe/list toggle
- [x] Procedural stadium generator (deterministic GLB) + GLB manifest loader (max 3 models)
- [x] List view, match drawer (Overview, Stats, Lineups, Pulse, conditional 2D Replay), REPLAY badge everywhere
- [x] Following tab, follow buttons, service worker + Web Push subscribe, in-app goal toasts (deduped)
- [x] Dev Panel (budget, fetch buttons, showcase scheduler, replay controls, sim job counts)
- [x] Country borders/labels (Natural Earth 1:50m, en/tr/ar), Kuwait quick-jump, WebGL fallback
- [x] Accept: Playwright replay → ≥ 5 dots → glow + toast < 2 s → drawer tabs → fly-to; FPS 113 with 200 markers (DECISIONS "Live frontend")
## Phase 8 — Explore graph UI — graph workstream
## Phase 9 — Simulation worker & replay player — sim workstream
## Phase 10 — Play module & Owner Console — play workstream
- [x] Teams, membership rules, invite codes, join requests, leadership transfer
- [x] Nearby teams (PostGIS ST_DWithin), map view, challenges + state machine
- [x] Matches, availability, open slots, guest applications
- [x] Pitches, free-slot algorithm (8.5), reservation requests + expiry job
- [x] Owner Console: profile, fields, pricing grid, blocks, calendar, requests, deals, recurring, analytics
- [x] Play notifications (emitPlay to rt:user + notifications rows; ev:play for push)
- [~] Accept: API e2e + browser (en/ar) verified; two-browser WS push pending the realtime gateway
- [x] Phase 11 item 1 (play part): pnpm db:seed + docs/DEMO_ACCOUNTS.md
## Phase 11 — Seed, polish, demo hardening — integration
