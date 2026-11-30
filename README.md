# Kickabout

Kickabout helps people find and organise casual football near them: a game on the beach, a five-a-side after work,
or a booked pitch against another group. It also shows real pro matches with logos, and has Discover tools (career
chains, Historic Moments). Private showcase build. Languages: en / tr / ar (RTL). Light and dark themes.

## Quick start (Docker)

Requirements: Docker Desktop with at least 6 GB of memory.

```sh
cp .env.example .env                      # defaults work as-is; no API keys needed
cd infra
docker compose --profile apps up -d       # builds and starts everything; the one-shot `seed` service loads the demo world
docker compose --profile apps ps          # every service healthy; migrate + seed exited 0
docker compose --profile apps run --rm seed   # re-seed at any time (idempotent; do it shortly before a demo)
```

| URL | What |
|---|---|
| http://localhost:8080 | App (Caddy → web, `/api`, `/ws`, `/s3`) |
| http://localhost:8080/api/readyz | Readiness of api + dependencies |
| http://localhost:9001 | MinIO console (`S3_ACCESS_KEY` / `S3_SECRET_KEY`) |
| http://localhost:7700 | Meilisearch |

Demo logins are in [docs/DEMO_ACCOUNTS.md](docs/DEMO_ACCOUNTS.md). Every password is `DEMO_PASSWORD`.
For a single-host showcase with production builds, add `-f docker-compose.showcase.yml` (see the header of that file).

## Dev setup

```sh
pnpm install                               # Node ≥ 22, pnpm 11 (corepack enable)
cp .env.example .env
cd infra && docker compose up -d           # data services only: postgres/postgis, redis, meilisearch, minio
cd .. && pnpm db:migrate && pnpm db:seed
pnpm dev                                   # every app in watch mode; web on http://localhost:5173 (proxies /api → :3000)
pnpm lint && pnpm typecheck && pnpm test   # checks
pnpm test:e2e                              # Playwright against the Docker stack on :8080
```

The Python sim-worker (`apps/sim-worker`) builds clips from open tracking data in `data/raw`. It runs in Docker. See [docs/SIM.md](docs/SIM.md).

## Architecture

| Service | Role |
|---|---|
| `apps/web` | React + Vite SPA: Play, Matches, Discover, You, Owner Console. MapLibre maps, Cesium globe (secondary view) |
| `apps/api` | Fastify REST: auth, groups and games, pitches and bookings, extras, matches, Discover, search |
| `apps/realtime` | WebSocket gateway (2 replicas), fed by Redis pub/sub. Live join/approve counts and goals |
| `apps/ingest-worker` | Polls match sources, normalises them, caches logos to MinIO, publishes live events |
| `apps/notify-worker` | In-app notifications and Web Push |
| `apps/index-worker` | Keeps the Meilisearch `entities` index in sync |
| `apps/sim-worker` | Python. Historic Moments 2D replays from open tracking datasets |
| `apps/graph-builder` | Wikidata ETL for players, clubs and careers (powers Discover) |
| `packages/*` | `db` (Drizzle, migrations, seed), `contracts`, `providers`, `ui` (kit), `design-tokens`, `i18n`, `runtime`, `config` |

Data stores: PostgreSQL 16 + PostGIS, Redis, Meilisearch, MinIO (S3).

Data sources, all free (licences in [docs/ATTRIBUTIONS.md](docs/ATTRIBUTIONS.md)):
- **ESPN public scoreboard API** (unofficial) for 100+ matches a day with logos. **TheSportsDB** (test key `123`) for Gulf leagues and badges.
  API-Football is an optional keyed upgrade. Details: [docs/MATCH_DATA.md](docs/MATCH_DATA.md).
- **Open-Meteo** (heat check) and **Aladhan** (prayer times) for game Extras. **Wikidata** (CC0) for careers and connections.
- **SkillCorner, Metrica, StatsBomb** open data for Historic Moments.

These endpoints are unofficial or free-tier. They are fine for a private showcase. A public launch needs licensed data.

## Docs

- [docs/PLAN_V2.md](docs/PLAN_V2.md) is the v2 plan. [docs/PROGRESS.md](docs/PROGRESS.md) tracks status and [docs/DECISIONS.md](docs/DECISIONS.md) records decisions.
- [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) is the 10-minute demo. Accounts are in [docs/DEMO_ACCOUNTS.md](docs/DEMO_ACCOUNTS.md).
- API: [API_GROUPS_GAMES](docs/API_GROUPS_GAMES.md), [API_EXTRAS](docs/API_EXTRAS.md), [API_DISCOVER](docs/API_DISCOVER.md), [LIVE_BACKEND](docs/LIVE_BACKEND.md), [MATCH_DATA](docs/MATCH_DATA.md).
- v1 background: [docs/PLAN.md](docs/PLAN.md), [docs/GRAPH.md](docs/GRAPH.md), [docs/SIM.md](docs/SIM.md).

Internal package names stay `@pw/*` (from the old name, PitchWorld). Users never see them.
