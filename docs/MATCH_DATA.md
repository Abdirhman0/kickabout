# Match data (v2 Phase C) — sources, cadence, caveats

> **Private showcase only.** ESPN's site API and TheSportsDB's free test key are unofficial / free endpoints with no
> licence for redistribution. A public launch needs licensed data (e.g. API-Football paid plan — still wired, see
> `docs/LIVE_BACKEND.md` — or another rights holder). Team logos are trademarks of their clubs.

## Sources (all key-less, $0)

| Source | Endpoint (built only in `packages/providers/src/http/hosts.ts`) | Used for |
|---|---|---|
| ESPN site API v2 | `…/apis/site/v2/sports/soccer/{slug}/scoreboard?dates=YYYYMMDD` | fixtures, scores, status + clock, goals/cards, team names, abbreviations, colours, logos, venue |
| ESPN site API v2 | `…/soccer/{slug}/summary?event={id}` | key events (goals with assists, cards, substitutions), lineups + formation, box-score stats, head-to-head (`seasonseries`) |
| TheSportsDB v1 (test key `123`) | `eventsday.php?d=YYYY-MM-DD&l={leagueId}` | Gulf leagues not on ESPN: Kuwait Premier League (4823), Qatar Stars League (4663), UAE Pro League (4678), Kuwait Emir Cup (5190), Kuwait Crown Prince Cup (5189) |
| TheSportsDB v1 | `searchteams.php?t={name}` | badge fallback for teams without a provider logo |

Verified 2026-11-29: ESPN date ranges (`dates=A-B`) are refused for soccer (HTTP 400) → one call per (league, day).
`sports/soccer/all/scoreboard` exists but has no league metadata and caps at 100 events (146 with `limit=500`), so we poll
per tracked competition. `kuw.1`, `qat.1`, `uae.1`, `egy.1`, `mar.1`, `kor.1` are not ESPN slugs (HTTP 400). TheSportsDB's
free key: `eventsday` per league works (2 events for Kuwait on 2026-11-29/30); `eventsseason` returns only the first 15 of a
season, `eventsnextleague` / `eventspastleague` one event each; bursts of ~10 calls trigger HTTP 429 lock-outs of several
minutes → paced at ≥ 10 s.

Tracked competitions: `packages/providers/src/open/competitions.ts` (61: UEFA, top-5 + Turkey, Saudi, Kuwait/Qatar/UAE,
AFC, South America, MLS, Liga MX, Japan, more Europe, domestic cups, rest of world, national teams), each with a
`priority` (lower = listed first). Override with `TRACKED_COMPETITIONS=eng.1,kuw.1,espn:<slug>,tsdb:<id>`.

## Pipeline

`OpenClient` (≤ 4 requests in flight globally, ≥ 10 s between TheSportsDB calls, exponential backoff on 429/5xx, 120 s
cooldown after a persistent 429, `PROVIDER_USER_AGENT`) → adapters (`espn.ts`, `thesportsdb.ts`) → the same `Normalizer` as
API-Football (one transaction per fixture: fixture row keyed by `(provider, provider_fixture_id)`, `entity_xref` rows for
teams/leagues/venues/players, events, lineups, stats + Pulse samples on change) → outbox → Redis → realtime / notify.
Goals emit `goal.scored` (scorer from the scoreboard `details`), scores tick `fixture.updated` / `fixture.summary`.
Events the provider stops listing (VAR-cancelled goal, corrected minute) are pruned so goal ordinals stay right.

Raw 200 responses are cached in `ingest_snapshots` only when the body changed; open-source rows older than
`SNAPSHOT_KEEP_DAYS` (2) are pruned hourly (API-Football snapshots are untouched — recorded replay uses them).

## Cadence (leader only, `apps/ingest-worker/src/open/cadence.ts`, planner runs every 5 s)

| What | Interval |
|---|---|
| Board sweep per competition: today, tomorrow (UTC) | 10 min (startup: immediately) |
| … yesterday / day after tomorrow | 30 min / 60 min |
| Board of a competition-day with a live match or kick-off within 15 min (or kick-off passed < 3 h, still "NS") | 30 s (TheSportsDB 120 s) |
| ESPN summary of every live match | 60 s |
| ESPN summary once at full time | once (marker `open:ftdone` in Redis; given up after 3 failures) |
| Matches "live" for > 4 h | ignored by the live cadence and `/fixtures/live` (stale providers) |

Typical load: ~61 × 2 boards / 10 min + live boards + summaries ≈ 20–30 ESPN requests/min; TheSportsDB ≤ 6/min.

## Logos

Provider URL is stored in `teams.logo_url` / `leagues.logo_url` on first sight and served immediately; the logo cache then
downloads it once to MinIO `logos/{provider}/{id}.png` (`league-{slug}` for leagues) and the API switches to
`storage.publicUrl(key)`. If the download fails the provider URL keeps being served. Teams without any provider logo get one
TheSportsDB badge search (7-day negative cache). `LOGO_FETCH_PROXY` (e.g. `https://wsrv.nl/?url={url}&w=256&output=png`)
is used only when a direct download fails — on this dev network the ISP filters `*.espncdn.com` (HTTP 307 to a filter
page, TLS reset), so the relay is what made the MinIO copies possible; browsers on such a network can then still show
logos because they load them from our MinIO.

## API

- `GET /fixtures?date=YYYY-MM-DD&tz=Asia/Kuwait&competition=eng.1,kuw.1&followed=1` — all real fixtures of a calendar day
  in `tz`, kick-off order; each row carries `competition {id,key,name,country,countryIso2,logoUrl,priority,kind}`,
  `minuteLabel`, `statusLong`, `provider`, team `logoUrl`s. `followed=1` needs a session. `replay=1` → ONLY replay rows.
- `GET /fixtures/live` — real live matches (+ finished in the last 30 min); `?replay=1` for the Dev Panel replay.
- `GET /competitions?tz=` — tracked list by priority with ids/logos and `fixturesToday` / `liveNow`.
- `GET /fixtures/:id` — detail with events, lineups (approximate `grid` derived from formation + positions), stats, `h2h`.
- The WS `live` room snapshot still includes running replays (tagged `source: "replay"`), as in v1.

## Caveats

- Unofficial endpoints can change shape or disappear without notice; adapters are tolerant but tests use recorded JSON
  (`packages/providers/test/fixtures/open/2026-11-29/`, refresh with `pnpm --filter @pw/providers capture:open <date>`).
- ESPN clock/score latency is typically 10–60 s behind TV; TheSportsDB free data lags much more (live statuses can stick).
- Amateur sides (e.g. early Coupe de France rounds, some CAF clubs) have no logo at ESPN or TheSportsDB → generated crest.
- No cross-provider entity merge: ESPN teams are new entities, separate from API-Football / StatsBomb rows.
- Geo: ESPN venues have no coordinates → league/venue country centroid + deterministic jitter (`geo_precision=country`).
