# Live backend — how to run it

Services of the live workstream (PLAN §3, §6, §8): `api` (live + dev modules), `ingest-worker` (leader), `realtime` (WS gateway, N×),
`notify-worker` (N×). All of them read the repo-root `.env` (via `@pw/runtime`).

## 1. One-time setup (worktree)

```bash
pnpm install
cp .env.example .env
# edit .env: DATABASE_URL=postgres://pw:pw@localhost:5432/pw_live, REDIS_URL=redis://localhost:6379/1, DEV_TOOLS=true
DATABASE_URL=postgres://pw:pw@localhost:5432/pw_live pnpm db:migrate   # migrate.ts does not load .env → pass it explicitly
```

VAPID keys for Web Push (dev): generate once and paste into `.env` (never commit):

```bash
node -e "const k=require('./apps/notify-worker/node_modules/web-push').generateVAPIDKeys();console.log('VAPID_PUBLIC_KEY='+k.publicKey+'\nVAPID_PRIVATE_KEY='+k.privateKey)"
```

The browser fetches the public key from `GET /api/push/public-key`. Without keys the notify-worker still writes in-app notifications and toasts; only push is skipped.

Provider keys (`APIFOOTBALL_KEY`, `FOOTBALLDATA_KEY`) are optional. Without them **no provider call is ever made**; the demo runs on the
offline historical bundle. With a key, run `pnpm probe:providers` once (≤ 4 manual calls) and read `docs/PROBE_PROVIDERS.md`.

## 2. Start (live workstream ports)

```bash
(cd apps/api && PORT=3100 pnpm start)
(cd apps/realtime && PORT=3101 pnpm start)          # start a second one on 3111 to see stateless fan-out
(cd apps/ingest-worker && PORT=3102 pnpm start)     # extra instances stay idle followers (lock:ingest)
(cd apps/notify-worker && PORT=3103 pnpm start)
```

Health: `GET /healthz`, `GET /readyz` on every port; `GET :3102/status` shows `leader` / `providerConfigured`.
Web dev server: `WEB_PORT=5180 DEV_API_TARGET=http://localhost:3100 DEV_WS_TARGET=ws://localhost:3101 pnpm --filter @pw/web dev`.

## 3. Demo without any API key — historical replay

1. Make an admin: register normally, then `update users set role='admin' where email='…'` (demo seed: `admin@demo.local`).
2. `POST /api/dev/replay/historical {"date":"2016-02-06"}` (speed 1/6/10/60, default 6 → a match in ≈ 16 min).
   Response `201 {runId, fixtures: 20, source: "bundle"}`. One replay runs at a time; `DELETE /api/dev/replay/:runId` stops it.
3. `GET /api/fixtures/live` → 20 fixtures `source: "replay"` across England/Spain/Italy/Germany/France, `geo.precision = "venue"`.
4. WS `ws://localhost:3101/ws`: `{"op":"sub","room":"live"}` → snapshot + `fixture.summary` / `goal.scored` deltas;
   `fixture:{id}` → FixtureDetail snapshot + `fixture.updated` / `goal.*`; `user` (login) → `user.notification` toasts; `dev` (admin) → budget/alerts.
5. Follow a team/league (`POST /api/follows`) to receive goal toasts + Web Push. Replay goals notify only users with
   `notification_prefs.replay_notifications` (demo accounts default ON).

Available bundles: `GET /api/dev/replay/sources`. Rebuild the bundle (StatsBomb Open Data, attribution required):
`pnpm --filter @pw/ingest-worker build:historical` (raw files cached in `$DATA_DIR/statsbomb`).

## 4. With a provider key

- Auto scheduler (every 30 s, leader only) polls during live windows; reference fetch 00:05/12:00 UTC.
- Dev Panel: `POST /api/dev/fetch {kind: live|scores|details|reference}` (manual pool), `POST /api/dev/showcase {startUtc, durationMin}`.
- `POST /api/dev/replay/historical {date}` for a date without a bundle uses 2 manual calls and caches the bundle in `$DATA_DIR/historical/<date>/`.
- `POST /api/dev/replay {kind:"recorded", date}` re-feeds that day's `ingest_snapshots` at original offsets × speed.

## 5. Where things live

| Concern | Code |
|---|---|
| BudgetedClient, ledger, token bucket, adapters, provider hostnames (`src/http/` only) | `packages/providers/src` |
| Shared read models (FixtureSummary / FixtureDetail / Pulse) used by api, realtime and ingest | `packages/providers/src/readmodel.ts` (`@pw/providers/readmodel`) |
| Budget status for Dev Panel, replay-run helpers, historical bundle loader | `packages/providers/src/{devstatus,replay-runs,historical}.ts` |
| Leader lock, scheduler, normalizer/diff, replay engine, logo cache | `apps/ingest-worker/src` |
| WS gateway | `apps/realtime/src/gateway.ts` |
| Goal/play push | `apps/notify-worker/src/worker.ts` |
| REST | `apps/api/src/modules/{live,dev}/routes.ts` |

## 6. Event contract cheatsheet (for the frontend)

Per fixture every state change bumps `fixtures.seq` once and emits `fixture.updated` (rt:fixture:{id}, ev:fixture) and
`fixture.summary` (rt:live) with that seq; each goal then gets its own next seq (`goal.scored`, later `goal.enriched` when a
scorer arrives after a score-only tick). So both rooms see contiguous seqs → `SeqTracker` works per room.
`source` is `"replay"` for every replay event.
