# Simulation worker & 2D replays (Phase 9)

Open tracking datasets → `sim_sources` + `sim_moments` (catalog) → on request a clip is built
(`clip.json.gz` in MinIO) → the web player (`ReplayCanvas`) plays it. Spec: `docs/PLAN.md` §9;
decisions and measurements: `docs/DECISIONS.md` → "Simulation".

```
web  ──POST /api/sim/moments/:id/build──► api ──BullMQ queue "sim" {momentId}──► sim-worker (Python)
 ▲                                          │                                     │ DATA_DIR/cache/tracks/*.npz
 │◄── WS room "user": sim.clip.updated ─────┼──── rt:user:{requester} / ev:sim ◄──┤ MinIO sim/clips/{momentId}.json.gz
 └──── GET /api/sim/clips/:id (poll 1.5 s) ─┘ presigned URL (10 min)             └ sim_clips.status
```

## Layout

| Path | What |
|---|---|
| `apps/sim-worker/src/simworker/` | `cli.py` (`catalog`, `build`, `worker`), `clip.py` (window → orient → resample 25 fps → smooth → encode), `track.py` (provider-neutral track cache), `providers/{skillcorner,metrica,statsbomb,pff}.py`, `builder.py` (job), `worker.py` (BullMQ + `/healthz` `/readyz`), `db.py`, `events.py` |
| `apps/sim-worker/tests/` | pytest with a synthetic tracking fixture |
| `apps/api/src/modules/sim/routes.ts` | `GET /sim/sources`, `GET /sim/sources/:id/moments`, `GET /sim/moments`, `POST /sim/moments/:id/build`, `GET /sim/clips/:id` |
| `packages/contracts/src/sim.ts` | DTOs, `ClipDocument`, `SimClipUpdatedPayload` |
| `packages/ui/src/replay/` | `decode.ts` (pure decoder/sampler/pitch geometry) + `ReplayCanvas.tsx` |
| `apps/web/src/features/moments/` | Historic Moments page (`/explore/moments`), `ReplayTab({ simSourceId })`, `useReplayLoader` |
| `apps/web/scripts/measure-replay.mjs` | Headless-Chrome timing + frame-rate check |

## Configuration (env)

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL`, `REDIS_URL` | from the repo `.env` | same as the TS services (the worker reads the nearest `.env` without overriding exported vars) |
| `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` | MinIO defaults | clip storage |
| `DATA_DIR` | main checkout `data/raw` | raw downloads + `cache/tracks/*.npz` (never committed) |
| `SIM_WORKER_PORT` / `PORT` | 3005 | health server (`SIM_WORKER_PORT` wins, so a shared `.env` with the api's `PORT` does not collide) |
| `SIM_CONCURRENCY`, `SIM_JOB_TIMEOUT_S` | 2, 120 | BullMQ worker |
| `SIM_SKILLCORNER_MATCHES` | `2017461,2015213` | SkillCorner match ids (see `data/matches.json` upstream) |
| `SIM_METRICA_GAMES` | `1,2,3` | Metrica sample games |
| `SIM_STATSBOMB_COMPETITIONS` | `43:106,55:282` | `competition_id:season_id` pairs (WC 2022, Euro 2024) |
| `SIM_STATSBOMB_MATCHES_PER_COMPETITION` | 2 | most recent matches with 360 data |

## Local setup

```bash
cd apps/sim-worker
pip install uv                 # once
uv python install 3.12         # local Python may be newer
uv sync                        # creates .venv with Python 3.12 + dev tools
```

Create and migrate the database first (the db CLI does not read `.env`):

```bash
DATABASE_URL=postgres://pw:pw@localhost:5432/pw_sim pnpm db:migrate
```

### Catalog

```bash
cd apps/sim-worker
uv run simworker catalog                      # all providers; downloads are cached (size-checked)
uv run simworker catalog --providers metrica  # subset
uv run simworker catalog --emit-all           # also re-emit ev:entity for every moment (search re-index)
```

The first run downloads about 370 MB and converts every match into a track cache
(kloppy needs about 1–1.5 min per Metrica game); later runs take about 10 s.
Re-running is idempotent: existing moments are kept, so clip ids stay stable.
PFF is used only when `DATA_DIR/pff/` contains files (see DECISIONS S9).

### Build one clip synchronously (debugging)

```bash
uv run simworker build <momentId>   # prints {"status":"ready","ms":…,"frames":…,"bytes":…}
```

### Run the worker

```bash
uv run simworker worker             # BullMQ queue "sim", health on :$SIM_WORKER_PORT
curl localhost:3305/healthz; curl localhost:3305/readyz
```

### Against another database / Redis

Every setting is an env var, so point it elsewhere:

```bash
DATABASE_URL=postgres://pw:pw@localhost:5432/pitchworld REDIS_URL=redis://localhost:6379/0 \
  uv run simworker catalog
DATABASE_URL=postgres://pw:pw@localhost:5432/pitchworld REDIS_URL=redis://localhost:6379/0 SIM_WORKER_PORT=3005 \
  uv run simworker worker
```

The api that enqueues jobs must use the **same Redis database** as the worker.

## Docker

The image is built from the repo root (`infra/docker-compose.yml` service `sim-worker`, profile `apps`,
which mounts `../data/raw` at `/data/raw` and exposes health on 3005):

```bash
docker build -f apps/sim-worker/Dockerfile -t pitchworld-sim-worker .
docker run --rm -p 3305:3005 \
  -e DATABASE_URL=postgres://pw:pw@host.docker.internal:5432/pw_sim \
  -e REDIS_URL=redis://host.docker.internal:6379/3 \
  -e S3_ENDPOINT=http://host.docker.internal:9000 \
  -v "$PWD/data/raw:/data/raw" pitchworld-sim-worker              # worker (default CMD)
docker run --rm … pitchworld-sim-worker simworker catalog          # catalog inside the image
```

## Quality gates

```bash
cd apps/sim-worker
uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest
pnpm --filter @pw/api exec vitest run test/sim.test.ts       # API integration (Redis db 24)
pnpm --filter @pw/ui test                                     # decoder + ReplayCanvas
node apps/web/scripts/measure-replay.mjs                      # needs api :3300, worker, vite :5380, Chrome
WARM=1 node apps/web/scripts/measure-replay.mjs
```

## Clip format

`ClipDocument` (`packages/contracts/src/sim.ts`). Frames are base64 little-endian Int16,
`frameCount × entities × 2`, decimetres, `-32768` = missing. Clip coordinates are metres from the
centre spot (x right, y up), and the home team always attacks left → right. Entity 0 is the ball.
