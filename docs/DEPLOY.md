# Deploying Kickabout (auto-deploy on every push)

The hosted app is two parts:

| Part | Host | What it runs |
|---|---|---|
| Web (the site people open) | Vercel | `apps/web`, built with `pnpm --filter @pw/web build` (see `vercel.json`) |
| API + workers | Railway | `apps/api` (+ realtime, notify/index workers if deployed); `/api/*` on Vercel is forwarded here |

The API applies new database migrations by itself when it starts (`MIGRATE_ON_START`, on by default), so a redeploy is all a schema change needs.

## One-time setup: deploy automatically from GitHub

**Vercel**
1. Vercel dashboard → the Kickabout project → Settings → Git.
2. Connect the GitHub repository `Abdirhman0/kickabout`, production branch `main`.
3. From then on every push to `main` builds and publishes the site (about 2–3 minutes).

**Railway**
1. Railway dashboard → the API service → Settings → Source.
2. Connect the same GitHub repository, branch `main`, and turn on automatic deploys.
3. Do the same for each worker service if they run on Railway.

## Settings to check on Railway

| Variable | Why |
|---|---|
| `ADMIN_EMAIL` | The account that becomes admin on start (e.g. the fc12 account's email) |
| `ADMIN_PASSWORD` | Only needed if that account doesn't exist yet (12+ characters) |
| `MIGRATE_ON_START` | Leave unset or `true` |
| `DATABASE_URL`, `REDIS_URL` | Already set if the API runs today |

## If the live site looks old

1. Vercel → Deployments: is the newest commit from `main` there and green?
2. Railway → Deployments: same check for the API.
3. Open `https://<your-site>/api/health` — it should answer.
4. Hard-refresh the browser (the app caches itself for offline use).
