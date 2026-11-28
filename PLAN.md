# PITCHWORLD — Agent Implementation Plan (v1.0)

> **Audience:** an autonomous coding agent (single or multi-agent). Follow this document top to bottom. Every phase lists exact deliverables, file paths, and acceptance checks. Do not invent features that are not listed; do not skip phases. When this plan says **VERIFY**, run the described check and record the result in `docs/DECISIONS.md` before continuing.
>
> **Product goal:** an investor **showcase** web app (not sold, not public) that combines:
> - **Module A — Live World:** live football on a 3D globe, match detail, search (Ctrl+K), followed teams + goal notifications, a world-scale "football knowledge graph", and 2D tracking-data replays.
> - **Module B — Play:** an amateur football platform: teams, availability, challenges between nearby teams, "need players" slots, and a pitch-owner console (free-slot publishing, reservation requests with offline payment).
>
> **Hard constraints:** monthly data budget = **$0** (free tiers and open datasets only). The demo must run flawlessly for a **15-minute investor session**. Web only (desktop-first, responsive down to 1024px; mobile web best-effort ≥ 390px). Global market; must support **English, Turkish, Arabic (RTL)**; Kuwait is an explicit target locale.

---

## 0. Agent Operating Rules

1. Work phase by phase (Section 16). A phase is done only when all its acceptance checks pass.
2. Maintain `docs/PROGRESS.md` (checklist mirroring Section 16) and `docs/DECISIONS.md` (every VERIFY result and every deviation with reason).
3. Never exceed the external API budget (Section 6). All calls to paid/limited providers go through the `BudgetedClient` — no direct `fetch` to provider URLs anywhere else. A lint rule enforces this (Phase 1).
4. Never commit secrets. Use `.env` (git-ignored) and `.env.example` (committed, placeholder values).
5. TypeScript `strict: true` everywhere. Python `mypy --strict` for the sim worker.
6. Every service exposes `GET /healthz` (liveness) and `GET /readyz` (dependencies reachable).
7. Every user-facing string goes through i18n (en/tr/ar). No hard-coded UI text.
8. Do not use real business names for seeded pitches or amateur teams. All seed data is fictional and flagged `is_demo = true`.
9. When an external fact in this plan is uncertain, it is marked **VERIFY**. If verification fails, use the documented fallback; never silently drop a feature.

---

## 1. Product Scope (what exists in v1)

### 1.1 Global shell
- Top bar (left → right): wordmark · tabs **Live**, **Following**, **Explore**, **Play** · search button (shows `Ctrl K` / `⌘ K` hint) · locale switcher · account menu.
- Account menu contains **Owner Console** if user role is `owner`, and **Dev Panel** toggle if `VITE_DEV_TOOLS=true`.
- `Ctrl+K` / `⌘+K` / search button opens the **Command Palette** from anywhere.

### 1.2 Module A — Live World
| Feature | Summary |
|---|---|
| Globe view (Live tab, default) | 3D globe; live fixtures as dots; goal → amber glow pulse; zoom-dependent detail levels; procedural/real stadium models at close zoom. |
| List view (Live tab toggle) | Same data as a dense scoreboard list grouped by league; the globe can be turned off (persisted per user/local). |
| Match detail drawer | Score, clock, scorers + assists, cards, subs, stats (possession etc.), lineups on a formation grid, **Match Pulse** (event-driven 2D pitch), **2D Replay** tab when tracking data exists. |
| Following tab | Pinned teams/leagues/fixtures; live cards of their matches; goal notifications (Web Push + in-app toast). |
| Command Palette | Search fixtures, teams, players, leagues, countries, pitches, amateur teams. Selecting a live fixture while the globe is on → camera fly-to → detail drawer opens. |
| Entity pages | Player summary (origin, current club, career by club with apps/goals, position, age), Team summary (squad by season, arrivals/departures, coach), League, Country. |
| Explore tab (Graph) | World football graph: Country ← League ← Club ← Players/Coach. Focus + dimming by hop distance; time slider over seasons. |
| Historic Moments | Catalog of 2D tracking replays from open datasets; fetch-on-click via the simulation worker. |
| Replay Mode | Re-plays a recorded/historical match day through the exact live pipeline, labelled **REPLAY**. Guarantees a demo when nothing is live. |

### 1.3 Module B — Play
| Feature | Summary |
|---|---|
| Teams | Create/join/leave; one team per user at a time; leader role; invite code; leadership transfer. |
| Availability | Per upcoming team match each member toggles **I'm in**. No toggle = **not going**. Team shows `in / needed`. |
| Nearby teams | List + 2D map of teams near the user's chosen home area; squad size, preferred format, distance. |
| Challenges | Leader picks opponent + pitch + free slot → challenge → accept/decline → match + reservation request. |
| Need players | Leader opens N guest slots for a match; nearby users with "available as guest" can apply; leader accepts. |
| Pitches | Map + search; tapping a pitch shows fields, free slots for the next 7 days, price per slot, payment methods, amenities, contact. |
| Reservation request | No in-app payment. Request holds the slot as *pending* until the owner confirms/declines or it expires. Payment happens at the venue as listed. |
| Owner Console | Fields, weekly schedule & prices, manual blocks (phone bookings), request inbox, calendar, last-minute deals, recurring bookings, occupancy & missed-demand analytics. |
| **Explicitly excluded** | Team scores/ELO/rankings and match results (abuse-prone, unverifiable). Player ratings. In-app payments. Chat (use contact links). |

### 1.4 Dev Panel (showcase operator tools, `VITE_DEV_TOOLS=true` only)
- API budget meter per pool (auto / manual / showcase reserve), reset countdown (00:00 UTC).
- **Fetch live now** (manual pool), **Fetch scores only** (1 call), **Fetch reference data** (manual pool).
- **Showcase window** scheduler (start time, duration — default 15 min).
- **Replay** controls (select recorded day, speed 1×/10×/60×, start/stop).
- Simulation job queue status.
- Toggle "Force REPLAY badge visible" is **not** offerable — the badge is always visible in replay (Section 15).

---

## 2. Data Sources (all $0)

| Domain | Source | Use | Notes |
|---|---|---|---|
| Live scores, events, lineups, stats | **API-Football** (api-sports.io) free plan — 100 requests/day, all endpoints, ~15 s update cadence | Primary live provider | **VERIFY** free plan season access (free plans have historically restricted seasons). Rate limit: configure 10 req/min (conservative; the docs report different per-minute caps across products). |
| Live scores fallback | **football-data.org** free tier — 12 competitions, 10 req/min | Secondary provider behind the same adapter | **VERIFY** whether free tier scores are delayed. Used only if the probe (Phase 3) shows API-Football cannot serve current live data. |
| Clubs, players, careers, coaches, leagues, countries, stadium coordinates | **Wikidata** SPARQL (CC0) | Knowledge graph + profiles + venue geo | Throttle: 1 concurrent query, ≥ 1 s between queries, User-Agent with contact email. |
| 2D tracking (full 22 players + ball) | **SkillCorner Open Data** (GitHub, MIT, credit requested) — 10 A-League 2024/25 matches with tracking + dynamic events (legacy: 9 matches 2019/20 top-5 leagues) | Simulation worker | Broadcast tracking; extrapolated players when off-camera. |
| 2D tracking + events | **Metrica Sports sample-data** (GitHub) — 3 anonymized matches, 25 fps | Simulation worker | **VERIFY** LICENSE file; "please be responsible" clause. |
| 2D tracking + events | **PFF FC World Cup 2022** — broadcast tracking + events for all 64 matches | Simulation worker (optional, highest showcase value) | Requires a request form → manual download into `data/raw/pff/`. Agent implements the parser; operator drops files. |
| Event locations + freeze frames | **StatsBomb Open Data** (incl. 360) | "Freeze-frame" moments (static, not animated) | Attribution + logo required by StatsBomb terms. |
| Map tiles (2D map) | **OpenFreeMap** (MapLibre vector tiles, no key) | Play module map | **VERIFY** style URLs. Fallback: Protomaps PMTiles regional extract self-hosted in MinIO. |
| Globe imagery | Cesium bundled **NaturalEarthII** (offline, no token) | Globe base layer | Darkened via ImageryLayer brightness/saturation. Optional Cesium ion token adds nicer imagery. |
| Stadium 3D | **Procedural stadium generator** (own code) + optional CC-BY GLB models | Globe close-zoom | Manifest records license per model. |
| Player market value | **None free** | Field rendered as "—  · Premium data" | Do not scrape Transfermarkt (Section 15). |

Parsing library for tracking formats: **kloppy** (Python, BSD-3) supports Metrica, PFF, SkillCorner and StatsBomb.

---

## 3. Architecture

### 3.1 Layers (each independently scalable)

```
                      ┌────────────────────────────────────────┐
 Browser (SPA)  ───►  │ EDGE: Caddy (TLS, routing, gzip/br)     │
                      └──┬───────────────┬───────────────┬─────┘
                         │ /             │ /api/*        │ /ws
                ┌────────▼──────┐ ┌──────▼──────┐ ┌──────▼────────┐
 PRESENTATION   │ web (static)  │ │ api  (N×)   │ │ realtime (N×) │   stateless
                └───────────────┘ └──┬───┬──────┘ └──────▲────────┘
                                     │   │ enqueue        │ Redis Pub/Sub fan-out
 MESSAGING         BullMQ queues ◄───┘   │                │
                   Redis Streams (domain events, durable) │
                         ▲      ▲        ▲        ▲       │
 WORKERS        ┌────────┴┐ ┌───┴─────┐ ┌┴───────┐ ┌──────┴──┐ ┌─────────────┐
                │ ingest  │ │ notify  │ │ index  │ │ sim (Py)│ │ graph-build │
                │ (1×,    │ │ (N×)    │ │ (N×)   │ │ (N×)    │ │ (batch job) │
                │ leader) │ └─────────┘ └────────┘ └─────────┘ └─────────────┘
                └─────────┘
 DATA           PostgreSQL 16 + PostGIS │ Redis 7 │ Meilisearch │ MinIO (S3)
```

### 3.2 Responsibilities

| Service | Lang | Scale | Responsibility |
|---|---|---|---|
| `web` | TS/React | CDN/static | UI. Never calls external providers except map tiles. |
| `api` | TS/Fastify | N stateless | REST, auth, validation, business rules for Play + Owner, read models for Live, enqueue jobs. |
| `realtime` | TS/Fastify + `ws` | N stateless | WebSocket sessions; subscriptions to rooms; consumes Redis Pub/Sub `rt:*`; sends snapshots on subscribe. Sticky sessions not required. |
| `ingest-worker` | TS | exactly 1 active (Redis lock `lock:ingest`, TTL 30 s, renewed every 10 s) | Budget ledger, schedulers (auto/showcase/manual), provider adapters, normalization, diffing, goal detection, replay engine. |
| `notify-worker` | TS | N | Consumes stream `ev:goal` → Web Push to followers; also Play notifications. |
| `index-worker` | TS | N | Consumes `ev:entity` → Meilisearch upserts. |
| `sim-worker` | Python 3.12 | N | Consumes BullMQ queue `sim` → fetch raw dataset (cache), extract moment clip, normalize, encode, store in MinIO, emit `ev:sim`. |
| `graph-builder` | TS (CLI) | batch | Wikidata ETL → Postgres → graph layout → binary graph artifacts in MinIO. |

### 3.3 Messaging contracts
- **Commands** (work to do): BullMQ queues `ingest-manual`, `sim`, `index-rebuild`, `notify-play`.
- **Domain events** (facts): Redis Streams with consumer groups: `ev:fixture`, `ev:goal`, `ev:entity`, `ev:sim`, `ev:play`. Max length 100 000 (approximate trimming).
- **Realtime fan-out**: Redis Pub/Sub channels `rt:fixture:{fixtureId}`, `rt:live` (all live summaries), `rt:user:{userId}`, `rt:dev`.
- Envelope (shared in `packages/contracts`):
```ts
type EventEnvelope<T> = {
  id: string;            // ULID
  type: string;          // e.g. "fixture.updated"
  occurredAt: string;    // ISO-8601 UTC
  source: "live" | "replay" | "historic" | "manual";
  entityId: string;      // e.g. fixture id
  seq: number;           // monotonically increasing per entity (fixtures.seq)
  payload: T;
};
```

### 3.4 Consistency ("everything in sync")
- Postgres is the single source of truth. Workers write to Postgres **in a transaction that also increments `fixtures.seq`**, then publish the event with that `seq` (transactional outbox: `outbox` table + publisher loop in the same worker, poll every 250 ms, mark `published_at`).
- Clients keep `lastSeq` per fixture; apply event only if `seq > lastSeq`; if `seq > lastSeq + 1` → refetch snapshot `GET /api/fixtures/:id`.
- On WS (re)connect: client sends `subscribe` → server responds with full snapshot for the room, then deltas.
- Play module writes are synchronous REST; after commit the api emits `ev:play` → realtime pushes `play.*` to affected users so all open screens update.

---

## 4. Tech Stack (fixed — do not substitute)

| Area | Choice |
|---|---|
| Monorepo | pnpm 9 workspaces + Turborepo |
| Frontend | Vite 6, React 19, TypeScript 5.x, TanStack Router, TanStack Query, Zustand |
| Styling | Tailwind CSS v4 with CSS variables from design tokens; Radix UI primitives (Dialog, Popover, Tabs, Tooltip, Toggle, Slider) |
| Command palette | `cmdk` |
| Globe | CesiumJS (direct, wrapped in `<GlobeView>`; no resium) |
| 2D map | MapLibre GL JS |
| Graph | sigma.js v3 + graphology (+ `graphology-layout-forceatlas2` in graph-builder only) |
| 2D replay renderer | Canvas 2D (own renderer) |
| i18n | i18next + react-i18next; ICU plurals; `dir` switching for `ar` |
| Backend | Node 22 LTS, Fastify 5, `@fastify/cookie`, `@fastify/rate-limit`, `ws` |
| Validation/contracts | Zod (shared `packages/contracts`), `zod-to-openapi` for docs |
| DB / ORM | PostgreSQL 16 + PostGIS 3 + `btree_gist`; Drizzle ORM + drizzle-kit migrations |
| Queue / bus | Redis 7, BullMQ (TS) and `bullmq` (Python) |
| Search | Meilisearch 1.x (geo search enabled) |
| Object storage | MinIO (S3 API) |
| Auth | Email + password (argon2id via `@node-rs/argon2`), server sessions in Postgres, httpOnly SameSite=Lax cookie |
| Push | Web Push (VAPID) via `web-push`; service worker in `web` |
| Sim worker | Python 3.12, `kloppy`, `numpy`, `pandas`, `boto3`, `redis`, `bullmq`; deps via `uv` |
| Testing | Vitest (unit), Playwright (e2e), pytest (sim) |
| Lint/format | ESLint (flat config) + Prettier; Ruff for Python |
| Runtime | Docker Compose (local + showcase host). Each service has its own Dockerfile. |

---

## 5. Repository Layout

```
pitchworld/
├─ apps/
│  ├─ web/                    # Vite React SPA
│  ├─ api/                    # Fastify REST
│  ├─ realtime/               # WebSocket gateway
│  ├─ ingest-worker/
│  ├─ notify-worker/
│  ├─ index-worker/
│  ├─ graph-builder/          # CLI
│  └─ sim-worker/             # Python (pyproject.toml, src/simworker/...)
├─ packages/
│  ├─ contracts/              # zod schemas, REST DTOs, WS messages, event envelopes
│  ├─ db/                     # drizzle schema, migrations, seed scripts
│  ├─ providers/              # API-Football + football-data adapters, BudgetedClient
│  ├─ design-tokens/          # tokens.json → CSS vars + TS constants
│  ├─ ui/                     # shared React components (design system)
│  ├─ i18n/                   # en.json, tr.json, ar.json
│  └─ config/                 # eslint, tsconfig, prettier presets
├─ infra/
│  ├─ docker-compose.yml
│  ├─ docker-compose.showcase.yml
│  ├─ Caddyfile
│  └─ minio/ (bucket bootstrap script)
├─ data/
│  ├─ raw/{skillcorner,metrica,pff,statsbomb}/   # git-ignored caches
│  └─ seed/                   # committed fictional seed JSON
├─ assets/stadiums/           # optional GLB + manifest.json (license per model)
├─ docs/  (PROGRESS.md, DECISIONS.md, ATTRIBUTIONS.md, DEMO_SCRIPT.md, API.md)
├─ .env.example
└─ turbo.json, pnpm-workspace.yaml, package.json
```

### 5.1 Environment variables (`.env.example`)
```
NODE_ENV=development
PUBLIC_BASE_URL=http://localhost:8080
DATABASE_URL=postgres://pw:pw@postgres:5432/pitchworld
REDIS_URL=redis://redis:6379
MEILI_URL=http://meilisearch:7700
MEILI_MASTER_KEY=change-me
S3_ENDPOINT=http://minio:9000
S3_ACCESS_KEY=pw
S3_SECRET_KEY=pwpwpwpw
S3_BUCKET=pitchworld
SESSION_SECRET=change-me-32-bytes-min
APIFOOTBALL_KEY=
APIFOOTBALL_BASE=https://v3.football.api-sports.io
APIFOOTBALL_DAILY_LIMIT=100
APIFOOTBALL_PER_MINUTE=10
FOOTBALLDATA_KEY=
PRIMARY_PROVIDER=apifootball        # set by Phase 3 probe
BUDGET_AUTO=75
BUDGET_MANUAL=25
SHOWCASE_DEFAULT_MINUTES=15
SHOWCASE_RESERVE_CALLS=40
TRACKED_LEAGUE_IDS=                  # comma list, set in Phase 3
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:demo@example.com
WIKIDATA_USER_AGENT=PitchWorldShowcase/1.0 (contact: demo@example.com)
VITE_API_BASE=/api
VITE_WS_URL=/ws
VITE_DEV_TOOLS=true
VITE_CESIUM_ION_TOKEN=               # optional
VITE_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/positron   # VERIFY
```

---

## 6. API Budget & Scheduling (API-Football, 100 calls/day)

### 6.1 Pools (reset 00:00 UTC)
| Pool | Calls | Use |
|---|---|---|
| `auto.reference` | 5 (taken from auto) | Daily fixture lists (today + tomorrow) for tracked leagues |
| `auto.live` | 70 (75 − 5) | Automatic live polling, incl. any showcase reserve |
| `manual` | 25 | Dev Panel buttons only |
| **Total** | **100** | Hard cap; the ledger refuses the 101st call |

### 6.2 Ledger
- Table `api_budget_ledger(day, pool, used, limit)`; increments in the same transaction as `api_calls_log` insert, using `SELECT … FOR UPDATE`.
- Before each call: `reserve(pool, n)`; after the response: read headers `x-ratelimit-requests-remaining` (daily) — if remaining < `100 − totalUsed`, set `used` so they match (provider is authoritative, never the other way). **VERIFY** header names on first call and record in DECISIONS.md.
- Per-minute token bucket in Redis: `APIFOOTBALL_PER_MINUTE` tokens/60 s.
- If a call fails with HTTP 429 or quota error: mark pool exhausted for the day, emit `rt:dev` alert, switch the UI to "last updated hh:mm" state (never error screens).

### 6.3 Live tick
One **tick** = 2 calls:
1. `GET /fixtures?live=all` → scores/status/elapsed for all live fixtures (filter to `TRACKED_LEAGUE_IDS` + any followed fixture in normalization, not in the request).
2. `GET /fixtures?ids=a-b-c…` (max 20 ids) → events, lineups, statistics for the **priority set**, ordered: fixtures followed by ≥1 user → fixtures in "featured" leagues (config) → highest-tier leagues → kickoff time. **VERIFY** the `ids` max (documented as multiple fixtures with events/lineups); if lower, adapt and record.

### 6.4 Automatic scheduler (runs every 30 s, inside ingest leader)
```
liveWindows   = union of [kickoff−5m, kickoff+130m] for today's tracked fixtures
remainingLive = auto.live.limit − auto.live.used − showcaseReserveRemaining
remainingMin  = minutes left today inside liveWindows (excluding showcase windows)
if now ∈ active showcase window:
    interval = showcase.durationMin*60 / floor(showcase.reserve/2)    # 15 min, 40 calls → 45 s
    draw from showcase reserve
elif now ∈ liveWindows and remainingLive ≥ 2:
    interval = max(300 s, remainingMin*60 / floor(remainingLive/2))
else: no tick
```
- Showcase window creation (Dev Panel or `POST /api/dev/showcase`): reserve `min(SHOWCASE_RESERVE_CALLS, remainingLive)` immediately (ledger column `reserved`). Unused reserve is released when the window ends.
- Reference fetch: at 00:05 UTC `GET /fixtures?date=YYYY-MM-DD` (today) and at 12:00 UTC (tomorrow) — 1 call each; filter tracked leagues locally. Remaining 3 reference calls: retries only.

### 6.5 Manual pool (Dev Panel)
| Button | Calls |
|---|---|
| Fetch live now | 2 (one tick) |
| Fetch scores only | 1 |
| Fetch fixture details (pick ≤20 ids) | 1 |
| Fetch reference (fixtures by date / league teams) | 1 |
| Build historical replay day | 2 (see 6.6) |
Button disabled with tooltip when the pool lacks calls. Counter shows `used/25` and reset countdown.

### 6.6 Replay engine (showcase insurance)
- **Recorded replay:** every provider response is stored in `ingest_snapshots`. `replay:record` is implicit. A "recorded day" = all snapshots of a UTC date. Replay re-feeds snapshots through the same normalizer with their original time offsets × speed.
- **Historical replay (works on day one):** pick a past date with big matches; call `/fixtures?date=` (1 call) and `/fixtures?ids=` for ≤20 finished fixtures (1 call). The engine synthesizes a timeline: kickoff at T0, each event at `T0 + elapsed minute (+extra)`, scores progress per goal event, statuses `1H → HT → 2H → FT`. Speed default 6× (a 90-minute match in 15 minutes).
- Replay events carry `source: "replay"`; UI shows a persistent **REPLAY** badge on the globe, list and detail views.
- Replay writes to separate rows (`fixtures.source = 'replay'`, distinct ids) — it never overwrites live rows.

### 6.7 Media
- Team/league logo URLs from provider responses are downloaded once into MinIO (`logos/{provider}/{id}.png`) and served from our domain. **VERIFY** whether media requests count against the quota; if they do, they are drawn from `manual`.

---

## 7. Database Schema (Drizzle, `packages/db`)

Conventions: `id` = `uuid` default `gen_random_uuid()` unless noted; timestamps `timestamptz`; money as `price_minor bigint` + `currency char(3)`; currency exponent from ISO-4217 table (`KWD` = 3, `TRY` = 2, `EUR` = 2). Enable extensions: `postgis`, `btree_gist`, `pgcrypto`, `pg_trgm`.

### 7.1 Football reference
```
countries(id, iso2 char(2) unique, name, wikidata_qid unique, centroid geography(Point))
leagues(id, wikidata_qid unique null, af_league_id int unique null, fd_code text null,
        name, short_name, country_id fk, kind enum(league,cup,international), tier int null, logo_key text null)
teams(id, wikidata_qid unique null, af_team_id int unique null, name, short_name varchar(4),
      country_id fk null, founded int null, is_national bool, venue_id fk null, logo_key text null,
      primary_color char(7) null, secondary_color char(7) null)
venues(id, wikidata_qid unique null, af_venue_id int unique null, name, city, capacity int null,
       geom geography(Point) null, model_key text null)
players(id, wikidata_qid unique null, af_player_id int unique null, full_name, known_as,
        birth_date date null, nationality_country_id fk null, position enum(GK,DF,MF,FW,UNK),
        height_cm int null, current_team_id fk null, notability int default 0)   -- sitelink count
coaches(id, wikidata_qid unique null, full_name, nationality_country_id fk null)
player_career(id, player_id fk, team_id fk, start_year int null, end_year int null,
              apps int null, goals int null, source enum(wikidata,provider))
coach_career(id, coach_id fk, team_id fk, start_year, end_year)
league_teams(league_id fk, team_id fk, season int, primary key(league_id,team_id,season))
entity_xref(id, provider enum(apifootball,footballdata,wikidata,skillcorner,metrica,pff,statsbomb),
            provider_id text, entity_type enum(team,league,player,venue,fixture), entity_id uuid,
            confidence real, is_manual bool, unique(provider,provider_id,entity_type))
```

### 7.2 Fixtures & live
```
fixtures(id, af_fixture_id int null, source enum(live,replay,historic), replay_run_id uuid null,
         league_id fk, season int, round text, kickoff_utc, status enum(NS,1H,HT,2H,ET,BT,P,FT,AET,PEN,SUSP,INT,PST,CANC,ABD,AWD,WO,LIVE),
         elapsed int null, home_team_id fk, away_team_id fk, home_goals int, away_goals int,
         venue_id fk null, geom geography(Point) null, geo_precision enum(venue,city,country),
         seq bigint default 0, updated_at,
         unique(af_fixture_id, source, replay_run_id))
fixture_events(id, fixture_id fk, minute int, extra int null, team_id fk, player_id fk null,
               assist_player_id fk null, type enum(goal,card,subst,var), detail text, comments text null,
               dedupe_key text unique)        -- sha1(fixture|minute|extra|type|detail|player)
fixture_stats(fixture_id fk, team_id fk, key text, value_num real null, value_text text null,
              primary key(fixture_id, team_id, key))
fixture_stat_samples(id, fixture_id fk, sampled_at, payload jsonb)   -- history for Match Pulse
fixture_lineups(fixture_id fk, team_id fk, formation text, coach_id fk null, players jsonb,
                primary key(fixture_id, team_id))  -- [{playerId, number, pos, grid:"x:y", starter}]
outbox(id bigserial, stream text, channel text null, envelope jsonb, created_at, published_at null)
ingest_snapshots(id, provider, endpoint, params jsonb, fetched_at, http_status int, body jsonb, calls int)
api_budget_ledger(day date, pool enum(auto_reference,auto_live,manual), used int, reserved int, limit_ int,
                  primary key(day,pool))
api_calls_log(id, day, pool, provider, endpoint, params jsonb, status int, remaining_header int null, at)
showcase_windows(id, start_utc, duration_min int, reserve_calls int, used_calls int, status enum(scheduled,active,done,cancelled))
replay_runs(id, kind enum(recorded,historical), source_date date, speed real, started_at, stopped_at null, status)
```

### 7.3 Simulation
```
sim_sources(id, provider enum(skillcorner,metrica,pff,statsbomb), provider_match_id text, title,
            home_name, away_name, match_date date null, fps int, has_events bool,
            license_note text, fixture_id fk null, unique(provider, provider_match_id))
sim_moments(id, source_id fk, kind enum(goal,shot,chance,highlight,freeze_frame), period int,
            t_start_ms int, t_end_ms int, label text, team_side enum(home,away,none), sort int)
sim_clips(id, moment_id fk unique, status enum(queued,processing,ready,failed), fps int,
          frame_count int null, object_key text null, error text null, created_at, finished_at)
```

### 7.4 Users & follows
```
users(id, email citext unique, password_hash, display_name, locale enum(en,tr,ar), role enum(player,owner,admin),
      home_geom geography(Point) null, home_label text null, available_as_guest bool default false,
      guest_radius_km int default 10, birth_year int null, created_at, is_demo bool)
sessions(id text pk, user_id fk, expires_at, created_at, user_agent text)
follows(user_id fk, entity_type enum(team,league,player,fixture), entity_id uuid, created_at,
        primary key(user_id, entity_type, entity_id))
push_subscriptions(id, user_id fk, endpoint text unique, p256dh, auth, created_at)
notification_prefs(user_id pk, goals bool, kickoff bool, play_updates bool)
notifications(id, user_id fk, kind text, payload jsonb, read_at null, created_at)
```

### 7.5 Play (amateur)
```
am_teams(id, name, short_code varchar(4), crest_seed int, leader_user_id fk, home_geom geography(Point),
         home_label, preferred_format enum(F5,F6,F7,F8,F11), bio text, invite_code char(8) unique,
         created_at, is_demo bool)
am_team_members(team_id fk, user_id fk unique, role enum(leader,member), joined_at,
                primary key(team_id,user_id))       -- user_id unique ⇒ one team per user
am_join_requests(id, team_id fk, user_id fk, status enum(pending,accepted,declined,cancelled), created_at)
am_challenges(id, from_team_id fk, to_team_id fk, field_id fk, slot_start, slot_end, format,
              message text, status enum(pending,accepted,declined,cancelled,expired),
              created_by fk, responded_at null, expires_at)
am_matches(id, challenge_id fk unique, home_team_id fk, away_team_id fk, field_id fk, slot_start, slot_end,
           status enum(awaiting_pitch,confirmed,cancelled,completed), reservation_id fk null, created_at)
am_availability(match_id fk, user_id fk, team_id fk, status enum(going,not_going), updated_at,
                primary key(match_id,user_id))      -- absent row ⇒ not_going
am_open_slots(id, match_id fk, team_id fk, needed int, position_hint enum(GK,DF,MF,FW,ANY), status enum(open,filled,closed))
am_slot_applications(id, open_slot_id fk, user_id fk, status enum(pending,accepted,declined,withdrawn),
                     unique(open_slot_id,user_id))
am_blocks(team_id fk, blocked_team_id fk, primary key(team_id,blocked_team_id))
reports(id, reporter_user_id, target_type, target_id, reason, created_at)
```

### 7.6 Pitches & owners
```
pitches(id, owner_user_id fk null, name, description, geom geography(Point), address_text, phone, whatsapp,
        payment_methods text[]  -- subset of {cash,card_on_site,bank_transfer,mobile_wallet}
        amenities text[]        -- {parking,showers,changing_rooms,cafe,lighting,indoor,bibs,ball_rental}
        timezone text, currency char(3), is_claimed bool, is_demo bool, created_at)
pitch_fields(id, pitch_id fk, name, format enum(F5,F6,F7,F8,F11), surface enum(artificial,grass,indoor_hard),
             indoor bool, active bool)
pitch_schedule_rules(id, field_id fk, weekday int 0..6, open_time time, close_time time,
                     slot_minutes int in (60,90), price_minor bigint, peak bool)
pitch_blocks(id, field_id fk, start_at, end_at, reason enum(phone_booking,maintenance,private_event,other), note)
pitch_reservations(id, field_id fk, start_at, end_at, requester_user_id fk, am_team_id fk null, am_match_id fk null,
                   status enum(requested,confirmed,declined,cancelled,expired,no_show,completed),
                   quoted_price_minor bigint, currency char(3), contact_note text, created_at, expires_at,
                   EXCLUDE USING gist (field_id WITH =, tstzrange(start_at,end_at,'[)') WITH &&)
                     WHERE (status IN ('requested','confirmed')))
pitch_deals(id, field_id fk, start_at, end_at, discount_pct int 5..70, created_at)
pitch_recurring(id, field_id fk, weekday, start_time, duration_min, label, contact_note,
                from_date, to_date, status enum(active,paused,ended))
search_demand_log(id, geom geography(Point), radius_km, wanted_date date, wanted_start time null,
                  format, result_pitch_ids uuid[], had_free_slot bool, created_at)
```

---

## 8. Backend Specification

### 8.1 Provider adapters (`packages/providers`)
```ts
interface LiveProvider {
  name: "apifootball" | "footballdata";
  fetchLive(): Promise<ProviderFixtureSummary[]>;               // 1 call
  fetchDetails(ids: string[]): Promise<ProviderFixtureDetail[]>; // 1 call (≤20)
  fetchByDate(dateISO: string): Promise<ProviderFixtureSummary[]>;
  fetchLeagueTeams(leagueId: string, season: number): Promise<ProviderTeam[]>;
}
class BudgetedClient { call(pool, endpoint, params): Promise<Response> } // the only HTTP path to providers
```
ESLint rule (`no-restricted-syntax`/custom): forbid string literals containing provider hostnames outside `packages/providers/src/http/`.

### 8.2 Normalization & diffing (ingest-worker)
1. Map provider ids → internal ids via `entity_xref`; unknown team → create `teams` row from provider data, enqueue xref matching (8.3).
2. Upsert fixture; compute diff vs. previous row: score change, status change, elapsed change, new events (by `dedupe_key`), stat changes.
3. For each goal (home/away goals increased): find matching goal event (same team, latest minute); if details not fetched this tick, emit `goal.scored` with `scorer: null`, then `goal.enriched` when details arrive.
4. Write `fixture_stat_samples` row per details fetch.
5. In the same transaction: `seq = seq + 1`, outbox rows: stream `ev:fixture` + channel `rt:fixture:{id}` + channel `rt:live` (summary); goal ⇒ also `ev:goal`.

### 8.3 Entity matching (provider ↔ Wikidata)
- Team: normalize names (lowercase, strip diacritics, remove tokens `fc, cf, sc, ac, afc, sk, club, de, futbol, kulübü`), compare with Wikidata label + aliases within same country; score = trigram similarity; accept ≥ 0.80; 0.60–0.80 → `docs/xref_review.csv` for manual override file `data/seed/xref_overrides.json`.
- Fixture geo: venue geom from Wikidata home venue (P115 → P625) → `geo_precision=venue`; else team city coords (P159/P131 → P625) → `city`; else country centroid + deterministic jitter (hash(fixtureId) → ±0.6°) → `country`.

### 8.4 REST API (`apps/api`, prefix `/api`)
Auth
```
POST /auth/register {email,password,displayName,locale}  POST /auth/login  POST /auth/logout  GET /me  PATCH /me
```
Live / reference
```
GET /fixtures/live                      -> FixtureSummary[] (+ replay flag)
GET /fixtures?date=YYYY-MM-DD&leagueId=
GET /fixtures/:id                       -> FixtureDetail (events, stats, lineups, seq, pulse)
GET /fixtures/:id/pulse                 -> PulseSeries
GET /teams/:id   GET /teams/:id/squad?season=   GET /teams/:id/transfers?season=
GET /players/:id GET /leagues/:id GET /countries/:iso2
GET /search?q=&types=&limit=            -> grouped results (Meilisearch proxy)
GET /graph/manifest  GET /graph/neighborhood/:entityId?hops=2&season=
POST/DELETE /follows {entityType, entityId}   GET /follows
POST /push/subscribe  DELETE /push/subscribe
```
Simulation
```
GET  /sim/sources   GET /sim/sources/:id/moments
POST /sim/moments/:id/build             -> {clipId, status}  (enqueue if not ready)
GET  /sim/clips/:id                     -> {status, url (presigned, 10 min) when ready}
```
Play
```
POST /am/teams  GET /am/teams/:id  PATCH /am/teams/:id (leader)  POST /am/teams/:id/leave
POST /am/teams/join {inviteCode} | POST /am/teams/:id/join-requests ; PATCH /am/join-requests/:id {accept|decline}
POST /am/teams/:id/transfer-leadership {userId}
GET  /am/teams/nearby?lat=&lng=&radiusKm=&format=
POST /am/challenges {toTeamId, fieldId, slotStart, format, message}
PATCH /am/challenges/:id {action: accept|decline|cancel}
GET  /am/matches?teamId=   GET /am/matches/:id
PUT  /am/matches/:id/availability {status: going|not_going}
POST /am/matches/:id/open-slots {needed, positionHint}
GET  /am/open-slots/nearby?lat=&lng=   POST /am/open-slots/:id/apply   PATCH /am/slot-applications/:id {accept|decline}
POST /am/teams/:id/block {teamId}   POST /reports
```
Pitches & owner
```
GET  /pitches?lat=&lng=&radiusKm=&format=&date=      -> with freeSlotCount for date
GET  /pitches/:id  GET /pitches/:id/availability?from=&days=7
POST /pitches/:id/reservations {fieldId, startAt, amTeamId?, contactNote}
PATCH /reservations/:id {action: cancel}     (requester)
-- owner (role=owner, owns pitch)
POST /owner/pitches  PATCH /owner/pitches/:id  POST /owner/pitches/:id/claim
CRUD /owner/fields  CRUD /owner/fields/:id/rules  CRUD /owner/fields/:id/blocks
GET  /owner/reservations?status=   PATCH /owner/reservations/:id {action: confirm|decline|no_show|complete}
CRUD /owner/deals  CRUD /owner/recurring
GET  /owner/analytics?pitchId=&from=&to=
```
Dev (only when `DEV_TOOLS=true` and user role `admin`)
```
GET /dev/budget  POST /dev/fetch {kind: live|scores|details|reference, params}
POST /dev/showcase {startUtc, durationMin}  DELETE /dev/showcase/:id
POST /dev/replay {kind, date, speed}  DELETE /dev/replay/:id
POST /dev/replay/historical {date, fixtureIds?}
```
All inputs validated with Zod from `packages/contracts`; all errors `{error:{code,message,details?}}`; rate limits: auth 10/min/IP, writes 60/min/user, challenges 5/day/team, reservation requests 10/day/user.

### 8.5 Business rules (deterministic)
- **One team per user:** enforced by `am_team_members.user_id unique`. Joining requires leaving first. Leader cannot leave while other members exist without transferring leadership; if leader is the only member, leaving deletes the team (soft delete).
- **Challenge:** only leaders; `to_team` not blocked; slot must be free at request time; `expires_at = min(created_at + 24h, slot_start − 2h)`. Accept ⇒ in one transaction: create `am_matches(status=awaiting_pitch)` + `pitch_reservations(status=requested, am_match_id)`. If the reservation insert violates the exclusion constraint → accept fails with `SLOT_TAKEN`.
- **Reservation:** `expires_at = min(created_at + 2h, start_at − 1h)`. Expiry job every minute marks `expired`. Owner confirm ⇒ reservation `confirmed`, match `confirmed`. Decline/expire ⇒ match `cancelled`, both teams notified. Unclaimed pitch ⇒ no request button; show phone/WhatsApp.
- **Availability:** `needed = playersPerSide(format)` (F5=5, F6=6, F7=7, F8=8, F11=11). Display `going/needed`; if `going < needed` show "Need {needed−going}". Changing availability locked 30 min before kickoff.
- **Open slots:** visible to users with `available_as_guest = true` within `guest_radius_km` of the pitch; guests are not team members.
- **Free slots algorithm** (per field, per day, pitch timezone): generate slots from `pitch_schedule_rules` for weekday; subtract `pitch_blocks`, `pitch_reservations(status in requested,confirmed)`, active `pitch_recurring`; drop slots starting in the past; label each slot `free | pending | booked`; attach price (peak/off-peak) and deal discount if overlapping a `pitch_deal`. Return `price_minor` + `currency`; UI formats with exponent.
- **Missed demand:** every `/pitches` search with a `date` writes `search_demand_log`; analytics shows searches in a 5 km radius where no free slot matched.

### 8.6 Realtime protocol (`/ws`)
Client → server: `{"op":"sub","room":"live"|"fixture:{id}"|"user"|"dev"}`, `{"op":"unsub",...}`, `{"op":"ping"}`.
Server → client: `{"op":"snapshot","room",data}`, `{"op":"event","room",envelope}`, `{"op":"pong"}`.
Auth: session cookie on upgrade; `user` and `dev` rooms require auth (+admin for dev). Heartbeat 25 s; drop after 60 s silence. Max 50 rooms per socket.

### 8.7 Notifications
- `notify-worker` consumes `ev:goal` (group `notify`): find followers of either team, the fixture or the league; send Web Push `{title:"GOAL · HOME 2–1 AWY", body:"67' Scorer (assist)", url:"/live?fixture=id"}` localized per user locale; also `rt:user:{id}` toast. Dedupe key `goal:{fixtureId}:{homeGoals}-{awayGoals}`, 24 h TTL. Replay goals are sent only to users who opted in to "Replay notifications" (default ON for demo accounts, OFF otherwise).
- Play notifications: challenge received/answered, reservation confirmed/declined/expired, slot application updates, availability reminder 24 h before match.

---

## 9. Simulation Worker (`apps/sim-worker`, Python)

### 9.1 Ingestion of sources (CLI `simworker catalog`)
- **SkillCorner:** download `data/matches.json` and per-match `{id}_match.json`, `{id}_tracking_extrapolated.jsonl`, `{id}_dynamic_events.csv` from the GitHub repo raw URLs into `data/raw/skillcorner/` (cache; never re-download if file exists with same size). Inspect `dynamic_events.csv` columns at implementation time; record in DECISIONS.md which event types map to `shot`/`goal`/`chance`. If no shot/goal type exists, generate `highlight` moments: top 8 windows per match by peak ball speed in the final third (12 s windows, non-overlapping).
- **Metrica:** Sample Games 1–3 via kloppy loaders; moments from events `SHOT` (goal if subtype contains `GOAL`).
- **PFF (optional):** if `data/raw/pff/` contains files, parse via kloppy; moments from shot events; else skip silently and show "Add PFF dataset" note in DECISIONS.md.
- **StatsBomb 360:** only `freeze_frame` moments (single frame, static render) for shots in a configured list of competitions (default: FIFA World Cup 2022, UEFA Euro 2024 — **VERIFY** availability in the repo's `competitions.json`).
- Writes `sim_sources` + `sim_moments`; emits `ev:entity` so moments are searchable ("Historic Moments").
- Optional linking: if a sim source matches a fixture (same teams + date via xref), set `sim_sources.fixture_id` → the match detail shows the **2D Replay** tab.

### 9.2 Clip build job (queue `sim`, payload `{momentId}`)
1. Load tracking for `[t_start_ms − 2000, t_end_ms + 1000]`. Goal/shot moment default window: event time −12 s … +4 s.
2. Normalize: pitch 105 × 68 m, origin at center, x right, y up; home team attacks left→right in the clip (flip if needed).
3. Resample to 25 fps (linear); smooth player positions with a centered moving average (5 frames); ball unsmoothed.
4. Encode `clip.json.gz`:
```json
{ "v":1, "fps":25, "pitch":{"l":105,"w":68}, "provider":"skillcorner",
  "attribution":"Data: SkillCorner Open Data",
  "teams":{"home":{"name":"…","color":"#…"},"away":{"name":"…","color":"#…"}},
  "entities":[{"k":"ball"},{"k":"p","side":"home","num":9,"name":"…"}, …],
  "frames":"<base64 Int16Array: frameCount × entities × 2, decimeters, -32768 = missing>",
  "markers":[{"f":288,"type":"shot","label":"Shot · 9"}] }
```
5. Upload to MinIO `sim/clips/{momentId}.json.gz`; set `sim_clips.status=ready`; emit `ev:sim` + `rt:user:{requester}`.
6. Failures: `status=failed`, `error` text; UI shows retry. Job timeout 120 s; concurrency 2 per worker.

### 9.3 UX (button-triggered, per user request)
- Match detail → **2D Replay** tab (only if linked) or Explore → **Historic Moments** list → moment card → **Load replay** button → `POST /sim/moments/:id/build` → progress state (queued/processing) via WS → player opens.
- Renderer (`packages/ui/src/replay/ReplayCanvas.tsx`): Canvas 2D, devicePixelRatio aware; pitch markings drawn from spec; players as 18 px discs with shirt number; ball 8 px with 0.8 s fading trail; interpolate between frames at rAF rate; controls: play/pause, scrub, 0.5×/1×/2×, step ±1 frame, toggle names; marker ticks on scrubber. Freeze-frame moments render a single frame with "Freeze frame (event moment)" label.
- Every clip shows its attribution line under the canvas.

---

## 10. Knowledge Graph (`apps/graph-builder`)

### 10.1 ETL (Wikidata SPARQL, paginated by country)
1. Countries with FIFA membership (association football national associations) → `countries`.
2. Leagues: items instance-of association football league (and subclasses) with country (P17), tier (P3983 if present) → `leagues`.
3. Clubs: instance-of association football club with league (P118), country (P17), home venue (P115), founded (P571) → `teams`, `venues` (P625 coords, P1083 capacity).
4. Players: humans with occupation association football player and ≥ 1 `member of sports team` (P54) whose team is in `teams`; qualifiers P580 start, P582 end, P1350 matches played, P1351 goals → `players`, `player_career`; P413 position, P2048 height, P569 birth date, P1532 country for sport (fallback P27).
5. Coaches: P286 head coach on club items (with P580/P582) → `coaches`, `coach_career`.
6. `notability` = number of Wikipedia sitelinks.
Query budget: one query per country per entity type; sleep 1 s between; retry 3× with exponential backoff on 429/timeout; store raw results in `data/raw/wikidata/{type}/{country}.json`. Exact SPARQL strings live in `apps/graph-builder/queries/*.rq` — **VERIFY** each against query.wikidata.org with a small `LIMIT` before the full run.

### 10.2 Graph model
- Nodes: `country`, `league`, `club`, `player`, `coach`.
- Edges: `league→country (IN_COUNTRY)`, `club→league (IN_LEAGUE, by season if known, else current)`, `club→country`, `player→club (PLAYED_FOR {start,end,apps,goals})`, `coach→club (COACHED {start,end})`.
- **World graph tier** (default load): all countries, leagues, clubs, coaches + players with `notability ≥ 5` or currently in a tier-1 league; cap 80 000 nodes (raise threshold until under cap; record final threshold).
- **Detail tier:** any node's neighborhood (2 hops) fetched from `/graph/neighborhood/:id`.

### 10.3 Layout (offline, deterministic)
1. Seed positions: countries placed by their real lon/lat projected (equirectangular, scale 1000); leagues on a ring (r=40) around their country; clubs on a ring (r=15) around their primary league; players/coaches on a ring (r=4) around their current/last club. Ring angle = hash(id) order (deterministic).
2. Run ForceAtlas2 (`barnesHutOptimize: true`, `gravity: 0.5`, `scalingRatio: 8`, `slowDown: 5`) for 300 iterations with fixed seed; countries pinned.
3. Export binary artifacts to MinIO: `graph/world/nodes.bin` (Float32 x,y,size; Uint8 type; Uint32 id-index), `graph/world/edges.bin` (Uint32 src,dst; Uint8 type; Uint16 startYear,endYear), `graph/world/meta.json` (id list, labels, version). Frontend loads with a progress bar.

### 10.4 Interaction (Explore tab)
- Node colors by type (tokens): country `--graph-country`, league `--graph-league`, club `--graph-club`, player `--graph-player`, coach `--graph-coach` (distinct hue, per user request).
- **Focus + dimming:** on select/search, compute BFS distance d from the focus (within current season filter): opacity/brightness `d=0 → 1.0 (size ×1.6, label always)`, `d=1 → 0.85`, `d=2 → 0.45`, `d≥3 or unreachable → 0.08`. Edges: shown if both ends ≥ 0.45, else 0.04 opacity. Animated over 320 ms.
- **Time slider:** seasons 1990–current; edges active if `start ≤ season ≤ end` (null end = current). Team node shows that season's squad as neighbors.
- Side panel for the focused node: player/team summary (same component as entity pages).
- Selecting a node from Command Palette while in Explore → camera animates to node and applies focus.
- Performance target: 80 000 nodes at ≥ 45 fps on a 2022 laptop GPU; labels only for d ≤ 1 or zoom-ratio threshold.

---

## 11. Frontend Specification

### 11.1 Routes (TanStack Router)
```
/                       → redirect /live
/live?view=globe|list&fixture=:id
/following
/explore?focus=:entityId&season=YYYY
/explore/moments
/player/:id  /team/:id  /league/:id  /country/:iso2
/play                   → my team dashboard or onboarding
/play/teams/nearby      /play/teams/:id   /play/matches/:id   /play/open-slots
/play/pitches?lat&lng   /play/pitches/:id
/owner                  → console home   /owner/pitches/:id/{calendar,fields,pricing,requests,deals,recurring,analytics}
/auth/login  /auth/register  /settings
```

### 11.2 Globe (`apps/web/src/features/globe`)
- Cesium `Viewer` with all default widgets disabled; `NaturalEarthII` imagery, `brightness 0.35, saturation 0.2, contrast 1.1`; sky atmosphere on, night side not simulated; `scene.fog` on.
- Fixture markers: `PointPrimitiveCollection`. Color: live `--live`, upcoming today `--text-lo`, finished `--text-md` (40 % alpha).
- **Goal glow:** on `goal.scored` for a fixture: marker pixelSize animates 10 → 34 → 12 px and color `--goal` with an additive `BillboardCollection` halo (radial gradient texture generated once on canvas) fading over 2.4 s; repeated 3 pulses; respects `prefers-reduced-motion` (single static highlight for 3 s).
- **Level of detail by camera height:**
  | Height | Display |
  |---|---|
  | > 8 000 km | Country clusters: one marker per country with live count badge (HTML overlay) |
  | 8 000–1 500 km | Individual fixture dots |
  | 1 500–150 km | Dot + mini scorebug overlay: `HOM 1–0 AWY · 63'` |
  | < 150 km | Full scoreboard card: crests, short names, score, clock, last event; click → detail drawer |
  | < 20 km | Stadium model at venue (if `geo_precision = venue`) |
- Overlays are pooled DOM nodes positioned each frame via `SceneTransforms.worldToWindowCoordinates`; max 40 visible, prioritized by followed > live > nearest to screen center; occlusion: hide when behind the globe.
- Fly-to: `camera.flyTo({destination: Cartesian3.fromDegrees(lng, lat, 2500), orientation:{pitch: -35°}, duration: 2.2})` then open drawer.
- **Stadium models:** if `venues.model_key` has a real GLB in `assets/stadiums/manifest.json`, load it; else generate a procedural stadium (Section 11.3). Models load lazily, max 3 in memory.
- Globe off: user toggle in Live tab header (`view=list`) persisted in localStorage (try/catch) and in `users` preference if logged in.

### 11.3 Procedural stadium (build-time script `apps/web/scripts/gen-stadiums.ts`)
- Three.js geometry → `GLTFExporter` → `public/stadiums/proc-{size}.glb` for size buckets S (<15k), M (15–40k), L (40–70k), XL (>70k).
- Geometry: pitch plane 105×68 m (turf texture stripes), 4 stands as extruded trapezoids (tier count S1, M2, L2, XL3), roof ring for L/XL, 4 floodlight masts for S/M. Neutral concrete material + team primary color accent on seats when known.
- Deterministic: no randomness.

### 11.4 Match detail drawer
- Right-side drawer (LTR) / left (RTL), 440 px; tabs: **Overview** (score header, timeline of goals with assists, cards, subs), **Stats** (paired bars), **Lineups** (formation grid from `grid "x:y"`), **Pulse**, **2D Replay** (conditional).
- **Match Pulse (live, event-driven, labelled "Approximate"):** 2D pitch canvas showing possession split bar; momentum strip over minutes where `momentum_t = 3·ΔshotsOnTarget + 1·ΔshotsOffTarget + 0.5·Δcorners` per team per stat sample, plotted as home(+) vs away(−); event markers placed in canonical zones (goal → 6-yard box of the conceding side, corner → corner arc, card → midfield band of the team's half). Never animate fake player movement.

### 11.5 Command palette
- `cmdk` dialog, 640 px, groups in order: **Live now**, Teams, Players, Leagues, Countries, Moments, Pitches, Amateur teams. Debounce 120 ms; `/api/search`.
- Keyboard: ↑↓ navigate, Enter open, `Tab` cycles groups, `Esc` close. Prefix filters: `p:` players, `t:` teams, `l:` leagues, `c:` countries, `m:` moments.
- Actions: live fixture → (globe on ? fly-to+drawer : list scroll+drawer); in Explore tab → focus node; otherwise navigate to entity page.

### 11.6 Entity pages
- **Player:** header (known name, nationality flag via emoji-free SVG flag set — use `flag-icons` CSS, MIT), age, position, height, current club; career table (club, years, apps, goals) + sparkline of goals per stint; "Open in graph" button; market value row "— · Premium data".
- **Team:** header (crest, country, league, founded, venue + capacity); season selector; squad list for season grouped by position; arrivals/departures diff vs previous season; coach history; "Open in graph".
- Avatars: monogram discs (no photos — Section 15).

### 11.7 Play UI
- Onboarding: set home area by clicking on the map (stored rounded to 3 decimals ≈ 110 m; displayed publicly only as area label + distance, never coordinates).
- Team dashboard: crest (generated SVG from `crest_seed`: shield shape + 2 tokens colors + short code), members, invite code, upcoming matches with availability toggle and `going/needed` meter, open slots.
- Nearby teams: split view — list (cards: crest, name, format, members count, distance, "Challenge" button for leaders) + MapLibre map (dark-recolored style; team markers as crest pins clustered).
- Challenge composer: step 1 opponent (prefilled), step 2 pitch (map/list sorted by distance to midpoint of both teams), step 3 free slot grid (7 days × slots) with prices, step 4 message → send.
- Pitch sheet: photos placeholder pattern, fields, amenities icons, payment methods chips, free slots grid, "Request reservation" (claimed) / "Call or WhatsApp" (unclaimed), "Payment at venue" notice.

### 11.8 Owner Console
- **Calendar:** week view per field; colors: free (outline), requested (striped), confirmed (filled), block (hatched), recurring (dotted border); drag to create a block.
- **Requests inbox:** list sorted by expiry; Confirm / Decline buttons; shows team name, requester, quoted price, contact note.
- **Pricing:** weekday × hour grid editor; peak toggle; slot length 60/90.
- **Deals:** "Fill empty slots" — pick free slots in next 48 h, apply % discount; deals highlighted to users with a tag.
- **Recurring:** weekly fixed bookings (e.g., company team every Tuesday 21:00).
- **Analytics:** occupancy % by weekday×hour heatmap (confirmed + blocks vs. available), revenue estimate (sum quoted prices of confirmed/completed), no-show rate (private), missed demand map/list (searches nearby with no free slot), top requesting teams.
- **Profile:** name, description, pin on map, contact, payment methods, amenities, timezone, currency.

### 11.9 i18n & RTL
- Locales `en` (default), `tr`, `ar`. `<html dir>` switches; use CSS logical properties only (`ms-*`, `me-*`, `start/end`); mirror drawers and icons with direction semantics; numbers: use Latin digits for scores and clocks in all locales (sports convention), locale formatting for dates/prices (`Intl.NumberFormat` with currency, KWD 3 decimals).
- Week start: from locale (`ar-KW` → Saturday). Weekend highlighting from locale data (Kuwait Fri–Sat).

---

## 12. Design Language — "Floodlight"

Concept: **night match under floodlights, broadcast scorebug precision.** Dark, calm, data-dense; light is used only to signal something (live, goal, selection). Avoid generic AI aesthetics.

### 12.1 Banned patterns (reject in review)
- Purple/blue gradients, mesh gradients, gradient text, glassmorphism/backdrop blur panels, neon outlines on everything.
- Emoji as icons; illustrations of smiling 3D characters; stock "hero" sections; centered marketing layouts inside the app.
- Drop shadows for elevation (use 1 px hairlines and surface steps), radii > 8 px, pill buttons everywhere.
- More than one accent color on a single component. Decorative animation without a data trigger.

### 12.2 Tokens (`packages/design-tokens/tokens.json`)
| Token | Hex | Use |
|---|---|---|
| `--bg-0` | `#0A0D0B` | App background (night) |
| `--bg-1` | `#111612` | Panels |
| `--bg-2` | `#18201A` | Raised rows, inputs |
| `--line` | `#243026` | Hairlines, dividers |
| `--text-hi` | `#EEF2EC` | Primary text ("chalk") |
| `--text-md` | `#A9B4AA` | Secondary |
| `--text-lo` | `#6E7A70` | Tertiary / disabled |
| `--turf` | `#2FBF71` | Brand accent: active tab underline, selection, primary button |
| `--turf-deep` | `#1F7A4A` | Pressed/primary hover, pitch stripes |
| `--live` | `#FF4D3D` | Live dot + live clock only |
| `--goal` | `#FFC53D` | Goal glow + goal events only |
| `--warn` | `#F2A93B` | Pending states |
| `--info` | `#7AB8FF` | Links, info badges |
| `--graph-country` `#7AB8FF` · `--graph-league` `#B39DFF` · `--graph-club` `#2FBF71` · `--graph-player` `#EEF2EC` · `--graph-coach` `#FFC53D` |
Accent coverage rule: `--turf` + `--live` + `--goal` together ≤ 10 % of any screen's pixels. All text pairs ≥ WCAG AA (verify with a script in Phase 1).

### 12.3 Typography (all SIL OFL)
- Display / scores / tabs: **Barlow Condensed** 600 (uppercase for tab labels, letter-spacing 0.04em).
- UI text: **IBM Plex Sans** 400/500/600; Arabic: **IBM Plex Sans Arabic**.
- Numbers, clocks, stats: **IBM Plex Mono** 500 with `font-variant-numeric: tabular-nums`.
- Scale (px): 12 / 13 / 14 (body) / 16 / 20 / 24 / 32 / 48 (score hero). Line-height 1.4 body, 1.1 display.

### 12.4 Layout & components
- 4 px grid; spacing scale 4, 8, 12, 16, 24, 32, 48. Radius: 4 (inputs, chips), 6 (cards), 8 (drawers/dialogs max).
- Top bar height 52 px, hairline bottom border, tabs underlined (2 px `--turf`) not filled.
- **Scorebug component** is the visual signature: `[crest] HOM  2 — 1  AWY [crest] | 67'` with live dot; mono digits; reused in globe overlays, list rows, Following cards, palette results.
- Data tables: 36 px rows, zebra none, hairline separators, right-aligned numbers.
- Icons: Lucide, 1.5 px stroke, 16/20 px.
- Empty states: one line of text + one action; no illustrations.
- Pitch markings motif: thin chalk lines (1 px `--line`) used as subtle section dividers in Play module headers.

### 12.5 Motion
- Durations 120 ms (hover/press), 200 ms (panels), 320 ms (graph focus, drawer), 2 200 ms (globe fly-to). Easing `cubic-bezier(0.2, 0.8, 0.2, 1)`.
- Motion only on: state change, data update (goal, score tick → digit roll 200 ms), navigation. `prefers-reduced-motion` → fades only.

---

## 13. Search Indexing (Meilisearch)
- Single index `entities` with `type` facet: `{id, type, name, aliases[], countryIso2, leagueName?, teamName?, notability, _geo?{lat,lng}, isLive?}`; searchable: name, aliases, teamName, leagueName; ranking rules: words, typo, proximity, attribute, `isLive:desc`, `notability:desc`, exactness. Typo tolerance on; synonyms file for common short forms (e.g., "gs" → Galatasaray, "man utd" → Manchester United, "barca" → Barcelona; stored in `data/seed/synonyms.json`).
- Pitches and amateur teams indexed with `_geo`; palette passes user location for geo-sorting those groups.
- `index-worker` consumes `ev:entity` and `ev:fixture` (updates `isLive`). Full rebuild command `pnpm --filter index-worker rebuild`.

---

## 14. Seed & Demo Data
- `data/seed/demo-users.json`: `admin@demo.local` (admin), 3 owners, 40 players across 3 cities — **Kuwait City** (Salmiya/Hawalli/Jabriya areas), **Ankara** (Sincan/Çankaya), **London** (Hackney/Brixton) — locales ar/tr/en. Passwords from env `DEMO_PASSWORD`.
- 12 fictional amateur teams (4 per city) with generated crests; 6 upcoming matches in different states (awaiting_pitch, confirmed, need-players).
- 9 fictional pitches (3 per city, names like "Night Turf Arena 3", "Northside Five"), 1–3 fields each, schedules 16:00–02:00 (Kuwait evenings) / 09:00–24:00, prices in KWD/TRY/GBP, a few deals and recurring bookings, 20 reservations across states, 200 synthetic `search_demand_log` rows for analytics.
- Seed command: `pnpm db:seed` (idempotent; deletes and recreates rows where `is_demo = true` only).
- `docs/DEMO_SCRIPT.md` (agent writes it in Phase 11): 15-minute flow — (1) globe spin + live/replay dots, goal glow; (2) Ctrl+K → team → fly-to → detail drawer; (3) Pulse + Lineups; (4) Historic Moment 2D replay; (5) Explore graph focus + season slider; (6) Following + push notification; (7) Play: nearby teams in Kuwait City, availability, challenge → owner console confirm in second browser window (realtime sync); (8) owner analytics. Include the pre-demo checklist: schedule showcase window, verify budget ≥ 40 auto + 10 manual, prepare a replay run, warm caches (graph, clips for 3 moments).

---

## 15. Legal & Compliance Notes (not legal advice — have counsel review before any public launch)

| Topic | Risk | v1 handling |
|---|---|---|
| API-Football / football-data ToS | Free tiers may restrict commercial use, redistribution, or display; logos/media rights belong to rights holders | Private showcase only; record ToS review in DECISIONS.md; commercial launch requires paid plan + license review. |
| Club crests, league logos (trademarks) | Using marks may imply endorsement; unlicensed commercial use infringes | Showcase-only behind login; feature flag `USE_REAL_CRESTS` (default true for demo) → when false, render generated monogram crests. Never use marks in marketing material. |
| Player names, stats | Generally factual data, but image/personality rights apply to photos & likeness | No player photos; monogram avatars only. |
| Market values | Proprietary datasets (e.g., Transfermarkt) — scraping violates ToS and database rights | Excluded; placeholder "Premium data". |
| Wikidata | CC0 | Attribution not required, still credited in ATTRIBUTIONS.md. Wikipedia text/images not used. |
| Tracking datasets | Each has its own terms (SkillCorner: MIT + credit request; StatsBomb: attribution + logo; Metrica: sample-data terms; PFF: terms accepted on request) | Per-clip attribution line; ATTRIBUTIONS.md; showcase only; re-check before any commercial use. |
| Maps | OpenStreetMap data ODbL; OpenFreeMap/Cesium terms | Map attribution control always visible ("© OpenStreetMap contributors"). |
| Fonts/icons | OFL / ISC / MIT | Listed in ATTRIBUTIONS.md. |
| Personal data (GDPR for UK/EU users, Turkey KVKK, Kuwait CITRA data privacy regulation — **VERIFY** current Kuwaiti rules) | Location, contact data, minors | Privacy notice + consent checkbox at register; data minimization; approximate home area; account deletion endpoint (`DELETE /me` hard-deletes personal data, anonymizes reservations); age gate 18+ for v1; no data sale; data export `GET /me/export`. |
| Location privacy | Exposing where people live/play | Public views show only area label + distance rounded to 0.5 km; exact pitch locations are business addresses (fine); team home areas never exact. |
| Business listings | Listing real pitches without consent; misrepresentation | Seed data fictional; real pitches appear only after an owner claims/creates them; "Unclaimed" label otherwise. |
| User-generated content | Harassment, fake teams | Report + block; rate limits; admin can soft-delete teams. |
| Payments | Not processed in-app | No payment data stored; UI states payment happens at venue. |
| Investor demo honesty | Replay mistaken for live | Persistent REPLAY badge (cannot be disabled); demo script states which parts are replay/open datasets. |

---

## 16. Implementation Phases (execute in order)

Each phase ends with: `pnpm lint && pnpm typecheck && pnpm test` green, PROGRESS.md updated.

### Phase 1 — Foundation
1. Init monorepo (pnpm, Turborepo, TS configs, ESLint/Prettier, Ruff).
2. `infra/docker-compose.yml`: postgres (postgis/postgis:16-3.4), redis:7, meilisearch, minio + bucket bootstrap, caddy; service skeletons with `/healthz`, `/readyz`.
3. `packages/design-tokens` → generates `tokens.css` + `tokens.ts`; contrast-check script (fails build if any declared text pair < AA).
4. `packages/i18n` with en/tr/ar skeletons; `packages/contracts` with envelope + error schema.
5. Web shell: top bar, tabs, routing, locale switch with RTL, empty pages, fonts self-hosted.
6. ESLint rule forbidding provider hostnames outside `packages/providers/src/http`.
**Accept:** `docker compose up` starts all services healthy; web shell renders in en/tr/ar (ar mirrored); contrast script passes.

### Phase 2 — Database & auth
1. Drizzle schema for Sections 7.1–7.6; migrations; extensions.
2. Auth endpoints, sessions, rate limits, `GET /me`, `DELETE /me`, `GET /me/export`.
3. Outbox table + publisher library (shared `packages/db/outbox.ts`).
**Accept:** migration up/down on empty DB; auth e2e (register/login/logout); exclusion constraint test rejects overlapping requested/confirmed reservations.

### Phase 3 — Providers, budget, probe
1. `BudgetedClient`, ledger, token bucket, header sync, call log.
2. API-Football adapter (live, ids, date, league teams); football-data adapter (same interface).
3. Probe CLI `pnpm probe:providers` (uses ≤ 4 manual calls): `/status`, `/fixtures?live=all`, one `/fixtures?ids=`, one `/fixtures?date=today`. Writes DECISIONS.md: header names, season access, ids max, whether live data is current. Sets `PRIMARY_PROVIDER` recommendation and `TRACKED_LEAGUE_IDS` (pick: top-5 European leagues, Süper Lig, Saudi Pro League, Kuwait Premier League if covered, UEFA CL/EL, CONMEBOL Libertadores, MLS — keep only those present).
**Accept:** unit tests for ledger (concurrency: 50 parallel reserves never exceed limit); probe output committed.

### Phase 4 — Ingest worker & realtime
1. Leader lock, schedulers (6.4), reference fetch, manual queue (6.5), showcase windows.
2. Normalization, diffing, goal detection, stat samples, outbox events.
3. Logo caching to MinIO.
4. Realtime gateway (8.6) with Redis Pub/Sub fan-out, snapshots on subscribe.
5. Replay engine: recorded + historical (6.6).
**Accept:** integration test with recorded fixture JSON (no network): a scripted sequence produces exactly the expected events and seq numbers; two realtime instances behind Caddy both deliver the same events to clients; historical replay of a stored day emits goals in time order at 6×.

### Phase 5 — Knowledge graph ETL & entity pages data
1. SPARQL queries (`queries/*.rq`), ETL with throttling and raw caching.
2. Entity matching provider↔Wikidata, overrides file, review CSV.
3. REST for players/teams/leagues/countries, squad by season, transfers diff.
4. Layout + binary export (10.3).
**Accept:** ETL completes for ≥ 50 countries; known checks: a famous club (e.g., Galatasaray) has squad data for ≥ 10 seasons; world-tier node count ≤ 80 000 recorded.

### Phase 6 — Search
1. Meilisearch index setup, synonyms, index-worker, rebuild command.
2. `/api/search` grouped results; palette UI (11.5).
**Accept:** query latency p95 < 100 ms locally; "gs", "galatasaray", "Galatasaray SK" return the same club first; prefix filters work.

### Phase 7 — Live UI (globe, list, drawer, following, push)
1. GlobeView with LOD, overlays pool, goal glow, fly-to, globe toggle.
2. Procedural stadium generator + optional GLB manifest loader.
3. List view, scorebug component, detail drawer (all tabs except 2D Replay), Match Pulse.
4. Following tab, follow buttons, service worker + Web Push, in-app toasts.
5. Dev Panel (budget meter, buttons, showcase scheduler, replay controls).
**Accept:** Playwright: start historical replay → globe shows ≥ 5 dots → a goal triggers glow and toast within 2 s of the event → palette select → fly-to + drawer. FPS ≥ 50 on globe with 200 markers (manual check recorded).

### Phase 8 — Explore graph UI
1. Binary graph loader with progress, sigma renderer, type colors, focus/dimming (10.4), time slider, side panel, palette integration.
**Accept:** focus on a club dims non-neighbors per the opacity table; season change updates neighbors; ≥ 45 fps at world tier (recorded).

### Phase 9 — Simulation worker & replay player
1. Python worker skeleton, BullMQ consumer, MinIO client.
2. `simworker catalog` for SkillCorner, Metrica, StatsBomb 360 (freeze frames), PFF (if present).
3. Clip builder + encoder (9.2); pytest with a small synthetic tracking fixture verifying normalization/flip and encoding round-trip.
4. `ReplayCanvas` + Historic Moments page + 2D Replay tab + button-triggered build with WS progress.
**Accept:** at least 20 moments cataloged; first clip build < 30 s with cold cache, < 1 s when ready; renderer plays at 60 fps with interpolation; attribution visible.

### Phase 10 — Play module & Owner Console
1. Teams, membership rules, invite codes, join requests, leadership transfer.
2. Nearby teams (PostGIS `ST_DWithin`), map view, challenges + state machine.
3. Matches, availability, open slots, guest applications.
4. Pitches, availability algorithm (8.5), reservation requests + expiry job.
5. Owner Console: profile, fields, pricing grid, blocks, calendar, requests, deals, recurring, analytics.
6. Play notifications (WS + push).
**Accept:** e2e scenario with two browsers: leader A challenges B → B accepts → owner sees request instantly → confirms → both teams' match pages switch to "Confirmed" without reload; availability counts update live; double-booking attempt fails with `SLOT_TAKEN`; KWD prices render with 3 decimals; Arabic UI fully mirrored.

### Phase 11 — Seed, polish, demo hardening
1. Seed script (Section 14), DEMO_SCRIPT.md, ATTRIBUTIONS.md.
2. Error/empty/loading states for every view; offline-tolerant UI ("last updated" stamps).
3. Performance pass: code-split Cesium and sigma routes; Lighthouse ≥ 85 performance on `/play` and `/following`.
4. Accessibility: keyboard navigation everywhere, focus rings (`--turf` 2 px), aria labels, reduced motion.
5. `docker-compose.showcase.yml` (production builds, `DEV_TOOLS=true`, single host).
**Accept:** full 15-minute DEMO_SCRIPT run-through on a clean machine with **zero live matches** (historical replay) and with live matches (showcase window), no console errors, budget never exceeded.

---

## 17. Testing Matrix (minimum)
| Layer | Tests |
|---|---|
| Ledger/budget | concurrency, header sync, exhaustion behavior, showcase reserve/release |
| Normalizer | score diff, event dedupe, late enrichment, status transitions, seq monotonicity |
| Replay | timeline synthesis ordering, speed scaling, source tagging |
| Play rules | one-team-per-user, leader leave rules, challenge expiry, exclusion constraint, availability lock, free-slot algorithm across DST and Fri–Sat weekend |
| Sim | coordinate normalization, flip, resample, encoding round-trip |
| Graph | BFS dimming levels, season filter |
| E2E (Playwright) | auth, palette fly-to, goal toast, graph focus, moment replay, challenge→confirm realtime, owner block creation, RTL snapshot |

---

## 18. Out of Scope for v1 (backlog for post-investment)
Paid data tiers (full live coverage, market values, real-time tracking), native mobile apps, in-app payments/deposits, chat, tournaments/leagues for amateurs, referee marketplace, verified match results, sponsor ads, multi-tenant owner billing.
