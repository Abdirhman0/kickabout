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
- [x] Accept: `docker compose --profile apps up` — all 9 app services healthy (api, 2× realtime, ingest, notify, index, sim-worker, web, caddy) + every `/readyz` ok; app served at :8080 (2026-11-29); web shell verified en/tr/ar (e2e `shell.spec.ts`, `rtl.spec.ts`)

## Phase 2 — Database & auth
- [x] Drizzle schema §7.1–7.6, extensions, EXCLUDE constraint
- [x] Auth endpoints, sessions, rate limits, `GET/PATCH/DELETE /me`, `GET /me/export`
- [x] Outbox table + publisher (`packages/db/src/outbox.ts`)
- [x] Accept: migration up/down on empty DB; auth e2e (register/login/logout); exclusion constraint test

## Phase 3 — Providers, budget, probe — live workstream
## Phase 4 — Ingest worker & realtime — live workstream
## Phase 5 — Knowledge graph ETL & entity pages data — graph workstream
- [x] SPARQL queries (`apps/graph-builder/queries/*.rq`, VERIFY recorded), throttled client, raw cache in `<main>/data/raw/wikidata`
- [x] Load into Postgres (upserts by wikidata_qid), entity matching + overrides + review CSV
- [x] REST: teams / squad / transfers / players / leagues / countries / graph manifest / neighborhood
- [x] Layout (seeds + ForceAtlas2 300 it.) + binary export to MinIO `graph/world/*`
- [x] Accept: ≥ 50 countries, Galatasaray ≥ 10 seasons, world tier ≤ 80 000 (see DECISIONS "Graph & search")
## Phase 6 — Search — graph workstream
- [x] Meilisearch `entities` index (settings, synonyms), index-worker consumers (ev:entity / ev:fixture / ev:play), rebuild command
- [x] `/api/search` grouped results, cmdk palette (§11.5)
- [x] Accept: p95 < 100 ms, gs / galatasaray / Galatasaray SK → same club, prefix filters (tests + latency script)
## Phase 7 — Live UI — live workstream
- [x] GlobeView (Cesium direct, code-split): LOD per §11.2, pooled overlays, goal glow, fly-to + drawer, palette handler, globe/list toggle
- [x] Procedural stadium generator (deterministic GLB) + GLB manifest loader (max 3 models)
- [x] List view, match drawer (Overview, Stats, Lineups, Pulse, conditional 2D Replay), REPLAY badge everywhere
- [x] Following tab, follow buttons, service worker + Web Push subscribe, in-app goal toasts (deduped)
- [x] Dev Panel (budget, fetch buttons, showcase scheduler, replay controls, sim job counts)
- [x] Country borders/labels (Natural Earth 1:50m, en/tr/ar), Kuwait quick-jump, WebGL fallback
- [x] Accept: Playwright replay → ≥ 5 dots → glow + toast < 2 s → drawer tabs → fly-to; FPS 113 with 200 markers (DECISIONS "Live frontend")
## Phase 8 — Explore graph UI — graph workstream
- [x] Binary loader with progress, sigma v3 renderer, token colours, focus/dimming (§10.4), season slider, side panel, palette focus
- [x] Entity pages (player, team, league, country) en/tr/ar
- [x] Accept: dimming table + season-neighbour unit tests; render timing recorded (DECISIONS)
## Phase 9 — Simulation worker & replay player — sim workstream
## Phase 10 — Play module & Owner Console — play workstream
- [x] Teams, membership rules, invite codes, join requests, leadership transfer
- [x] Nearby teams (PostGIS ST_DWithin), map view, challenges + state machine
- [x] Matches, availability, open slots, guest applications
- [x] Pitches, free-slot algorithm (8.5), reservation requests + expiry job
- [x] Owner Console: profile, fields, pricing grid, blocks, calendar, requests, deals, recurring, analytics
- [x] Play notifications (emitPlay to rt:user + notifications rows; ev:play for push)
- [x] Accept: API e2e + browser (en/ar) verified; four-context WS push verified end-to-end in Docker (`e2e/play.spec.ts`: owner confirm → both leaders *Confirmed* in ~0.3–1.1 s, no reload; 2026-11-29)
- [x] Phase 11 item 1 (play part): pnpm db:seed + docs/DEMO_ACCOUNTS.md
## Phase 11 — Seed, polish, demo hardening — integration
- [x] Seed (`pnpm db:seed`, idempotent, ~5 s), `docs/DEMO_SCRIPT.md` (wording aligned with the UI), `docs/ATTRIBUTIONS.md`
- [x] Error / empty / loading states: present on every view walked in the run-through (Live sync stamp, Explore progress/empty/error, Moments build states, Play/Owner loading/empty/error); realtime-down polling fallback not exercised
- [x] Performance: MapLibre code-split; entry chunk 673 → 451 KB (lazy tr/ar, no zod at entry, production React, font preload). Lighthouse performance (desktop, the desktop-first target): /play 99, /following 98–99 ≥ 85 ✓; mobile best-effort /play 79–84, /following 75–79 (DECISIONS I10–I11)
- [x] Accessibility: Lighthouse accessibility 100 on /play, /following, /live, /explore (DECISIONS I12)
- [x] Accessibility pass: keyboard navigation + `--turf` focus rings + reduced motion built in; Lighthouse accessibility 100 on /play, /following, /live, /explore after the I12 fixes (2026-11-29)
- [x] `infra/docker-compose.showcase.yml` (production builds, `DEV_TOOLS=true`, restart policies, single host); `docker compose -f docker-compose.yml -f docker-compose.showcase.yml --profile apps config` valid
- [x] §17 E2E matrix complete in Docker (2026-11-29): `palette`, `explore` (graph focus + season, moment replay), `play` (4 contexts: challenge → accept → confirm over WebSocket, live availability, SLOT_TAKEN, KWD 3 decimals, RTL), `owner` (block by drag), `rtl`, plus existing `shell`/`live` — **10 passed, 2 skipped** (`globe-fps` headed-only, `demo-rehearsal` opt-in)
- [~] Accept — **run-through 2026-11-29, zero live matches** (historical replay 2016-02-06 at 6×, `E2E_DEMO=1 npx playwright test e2e/demo-rehearsal.spec.ts`, Chrome, 4 windows): pre-demo checklist 1–7 and flow steps 1–9 **all passed** (4.2 min, goal glow + toast, palette fly-to, drawer tabs, Metrica + StatsBomb clips, graph season, Following goal toast, Play/Owner live sync, analytics, en/tr/ar). **Console errors: 0** across all windows. **Budget: 0 / 100 calls used** before and after (no provider key). Issues found and fixed (DECISIONS I2–I9): every clip failed to load in Docker (presign behind Caddy), ghost "Live now" fixtures after restarting a replay, 15 s search-index lag, Explore degree one season behind, no Explore → Historic Moments link, clip re-open 186 ms → 0 ms. The "with live matches (showcase window)" half needs a provider key and was not run

# v2: Kickabout (mirrors PLAN_V2 phases A–G)

Status as of 2026-11-30. **Done** means merged on `main`. Screen work for B–F is being built in other branches and is marked [~] until merged.

## Phase A: Identity & design system
- [x] Name Kickabout, "Matchday Paper" tokens (light + dark, 94 contrast pairs AA), Readex Pro + Big Shoulders, Phosphor icons
- [x] `packages/ui` kit (buttons, fields, date/time pickers, sheets, dialogs, toasts, crests, meters, coach marks…) + `/dev/ui` gallery
- [x] 4-tab navigation (Play / Matches / Discover / You), route redirects from v1, first-run welcome + coach marks
- [~] Restyle of every v1 feature screen (v1 pages run on compatibility aliases until their phase rebuilds them); Playwright shell/rtl specs not re-run; 390 px visual pass

## Phase B: Play rebuilt (groups & pickup games)
- [x] Backend: groups (casual/club, roles, join requests, invites), games (custom pin or listed pitch, internal / vs group / open, weekly, waitlist), split preview, people near you, notifications; seed (8 groups, 13 games); `docs/API_GROUPS_GAMES.md`; 17 API tests
- [~] Screens: Play home (map + lists), create-game stepper, game page, group page, people near you
- [ ] Acceptance B: 3-browser E2E (beach pin → request → approve → live counts → split) in en/tr/ar

## Phase C: Matches (real data, logos, list first)
- [x] Data backend: ESPN + TheSportsDB (key-less), 61 tracked competitions, logos cached to MinIO (+ `LOGO_FETCH_PROXY` relay), migration 0003; 127 real fixtures on 2026-11-29, logos 89 % (100 % outside two competitions); `docs/MATCH_DATA.md`
- [~] Screens: by competition / timeline / my matches / globe views, primary + secondary view pickers, date strip, match page
- [ ] Acceptance C: ≥ 80 matches with logos in the UI, view preferences persist

## Phase D: Discover (replaces Explore)
- [x] Backend: player & club profiles, "How are they connected?" path finder (p95 60 ms; Messi ↔ Ronaldo 2 hops, Al-Mutawa ↔ Salah 3 hops); `docs/API_DISCOVER.md`
- [~] Screens: profiles, connect chain, Historic Moments card grid
- [ ] Old graph code removed (still reachable at `/discover/graph`)

## Phase E: Extras tray
- [x] Backend: fair teams, heat & weather (Open-Meteo), prayer times + clash (Aladhan), cost splitter, best-day poll, who brings what, tray layout; migration 0002; `docs/API_EXTRAS.md`
- [~] Screens: drag & drop tray (dnd-kit; mouse, touch, keyboard) on Play home and game page

## Phase F: Globe as a secondary view
- [ ] Lighter palette, real logos on markers, country clustering, shared match sheet

## Phase G: QA, docs, demo
- [x] Docker: env vars for every v2 source in both compose files, migrate applies 0000–0003, one-shot `seed` service; `docker compose --profile apps config` valid (base + showcase)
- [x] README (Kickabout), ATTRIBUTIONS (v2 sources, fonts, libraries), DEMO_SCRIPT v2 (10 min, 🚧 marks on unmerged screens), DEMO_ACCOUNTS personas
- [ ] E2E for every main flow in en/tr/ar; Lighthouse desktop perf ≥ 90 / a11y ≥ 95 on Play, Matches, Discover
- [ ] Demo rehearsal of DEMO_SCRIPT v2 (blocked on the B–E screens)
