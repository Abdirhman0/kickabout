# Knowledge graph & search — operator guide

Owner: graph workstream (PLAN §10, §13, Phases 5/6/8). All commands run from the repo root with a `.env`
that points at your database (`DATABASE_URL`), MinIO (`S3_*`), Meilisearch (`MEILI_URL`, `MEILI_MASTER_KEY`)
and `WIKIDATA_USER_AGENT`.

## Pipeline

```
Wikidata SPARQL ──fetch──▶ ${DATA_DIR}/wikidata/<type>/<key>.json   (raw cache, never re-downloaded)
                 ──load───▶ Postgres §7.1 tables (upserts keyed by wikidata_qid) + MinIO graph/aliases.json
                 ──match──▶ entity_xref (provider teams → Wikidata teams) + docs/xref_review.csv
                 ──layout─▶ MinIO graph/world/{nodes.bin,edges.bin,meta.json}
Postgres ──index-worker rebuild──▶ Meilisearch index `entities` (+ live updates from ev:entity / ev:fixture / ev:play)
```

| Command | What it does |
|---|---|
| `pnpm --filter @pw/graph-builder build:graph` | `fetch → load → match → layout` (add `-- --skip-fetch=true` to rebuild from cache only) |
| `pnpm --filter @pw/graph-builder fetch -- --countries=TR,GB --limit=60` | Download raw SPARQL results (default: all FIFA countries, strongest first) |
| `pnpm --filter @pw/graph-builder load -- --countries=TR` | Upsert cached results into Postgres (idempotent) |
| `pnpm --filter @pw/graph-builder match` | Provider ↔ Wikidata team matching (§8.3) |
| `pnpm --filter @pw/graph-builder layout` | World tier + ForceAtlas2 (300 it.) + binary export |
| `pnpm --filter @pw/graph-builder status` | Row counts + cache size |
| `pnpm --filter @pw/index-worker rebuild` | Full Meilisearch rebuild (fills `<index>_tmp`, then swaps — no empty window) |
| `pnpm --filter @pw/index-worker start` | Stream consumers (health on `INDEX_WORKER_PORT`, default 3004; graph dev: 3204) |
| `pnpm --filter @pw/index-worker latency -- http://localhost:3200 10` | p50/p95 of `/api/search` over a 30-query mix |

`DATA_DIR` defaults to the **main checkout's** `data/raw` (worktrees resolve `<main>/.claude/worktrees/<x>` → `<main>/data/raw`),
so the cache survives worktree cleanup. It is git-ignored; never commit it.

## Fetch (Wikidata citizenship)

* One HTTP request at a time, ≥ 1 s between queries **plus 30 % of the previous query's duration** (keeps us
  well under WDQS's ~60 s-of-query-time-per-minute budget), `User-Agent` from `WIKIDATA_USER_AGENT`.
* 429 / 5xx / network errors: 3 retries, exponential backoff 2 s → 4 s → 8 s, `Retry-After` honoured.
  Server timeouts of a batched query split the batch in halves (down to single clubs) instead of hammering the same query.
* Failed countries are retried in a second pass; re-running `fetch` only downloads missing cache files.
* Queries (all verified with a small LIMIT first, see DECISIONS "Graph & search"): `apps/graph-builder/queries/*.rq`

| file | granularity | cache key |
|---|---|---|
| `countries.rq` | global (FIFA members via P463 Q253414) | `countries/all` |
| `leagues.rq` | global (P31/P279* Q15991303, P17, P3983) | `leagues/all` |
| `clubs.rq` | per country (P31 Q476028 + P17, ≥ 1 sitelink; P118 + P580/P582, P571, P1813, aliases) | `clubs/<ISO2>` |
| `venues.rq` | per 200 clubs (P115 → P625/P1083/P131, P159 → P625) | `venues/<ISO2>-<nnn>` |
| `coaches.rq` | per 200 clubs (P286 + P580/P582) | `coaches/<ISO2>-<nnn>` |
| `careers.rq` | per 40 clubs (P54 + P580/P582/P1350/P1351, P106 Q937857, sitelinks = notability) | `careers/<ISO2>-<nnn>` |
| `players.rq` | per 250 new players (P569, P2048 normalised, P413, P1532 → P27) | `players/<ISO2>-<sha1>` (content-addressed) |

## Load rules

* Countries: one row per ISO2; England/Scotland/Wales/NI and historical states fold into GB/DE/RU/RS/CZ
  (`apps/graph-builder/src/countries.ts`). Kosovo → `XK`.
* Clubs: `short_name` = P1813 (2–4 chars) or initials; `notability` = sitelinks.
* League membership (`league_teams`): P118 qualifier range clipped to 1990–current; no qualifiers → current season only.
* Venues: the venue with coordinates (largest capacity) becomes `teams.venue_id`; clubs without one get a
  **city-precision placeholder venue** (`venues.wikidata_qid = 'city:Q…'`, P159 coordinates). `/teams/:id` exposes
  `geo {lat,lng,precision: venue|city|country}` — the live workstream can use it for fixture geo (§8.3).
* Careers: open-ended stints end where the player's next stint starts; an open last stint older than 8 years
  ends one season after its start (Wikidata often lacks P582). `players.current_team_id` = the remaining open stint.
* Season convention: a season is named by its starting year (Jul–Dec → this year), e.g. 2026 = 2026/27.

## Matching (§8.3)

`normalizeName` (lowercase, strip diacritics, drop punctuation and `fc cf sc ac afc sk club de futbol kulübü`) +
pg_trgm-style trigram similarity against label + aliases in the same country. ≥ 0.80 → `entity_xref(provider='wikidata',
provider_id=<QID>, entity_type='team', entity_id=<provider team uuid>)`; 0.60–0.80 → `docs/xref_review.csv`.
Manual links / vetoes: `data/seed/xref_overrides.json`:

```json
{ "overrides": [ { "provider": "apifootball", "providerId": "645", "entityType": "team", "wikidataQid": "Q495299" } ] }
```

Re-run `match` whenever the live workstream has ingested new provider teams. Matched provider rows also get the
Wikidata team's `venue_id` when they have none. Reference routes resolve a provider team id to its Wikidata team
(`canonicalId`), and the search index only contains the Wikidata row.

## Artifacts (§10.3)

| key | format |
|---|---|
| `graph/world/nodes.bin` | `"PWN1"`, u32 n, f32 x[n], f32 y[n], f32 size[n], u32 idIndex[n], u8 type[n] (LE) |
| `graph/world/edges.bin` | `"PWE1"`, u32 m, u32 src[m], u32 dst[m], u16 startYear[m], u16 endYear[m], u8 type[m] (0 = unknown/open) |
| `graph/world/meta.json` | `{version, generatedAt, nodeCount, edgeCount, notabilityThreshold, seasons, ids[], labels[]}` |
| `graph/aliases.json` | `{ "<club QID>": ["alias", …] }` for search |

Node types: 0 country, 1 league, 2 club, 3 player, 4 coach. Edge types: 0 IN_COUNTRY, 1 IN_LEAGUE, 2 CLUB_COUNTRY,
3 PLAYED_FOR, 4 COACHED. Codec: `packages/contracts/src/graph.ts`. Served same-origin via `/s3/<bucket>/…`
(Caddy and the Vite dev proxy both map `/s3` to MinIO). `GET /api/graph/manifest` returns versioned URLs + byte sizes.

## Search (§13)

Single index (`MEILI_INDEX`, default `entities`, tests use `graph_test_<rand>_entities`), primary key `uid = <type>_<id>`.
Types: fixture (live only), team, player, coach, league, country (id = ISO2), moment, pitch, am_team (`_geo` on the last two).
Ranking: words, typo, proximity, attribute, `isLive:desc`, `notability:desc`, exactness, sort. Synonyms:
`data/seed/synonyms.json`. `/api/search?q=&types=&limit=&lat=&lng=` runs one multi-search query per palette group
(Live now, Teams, Players(+coaches), Leagues, Countries, Moments, Pitches, Amateur teams); prefixes `p: t: l: c: m:`.

Consumers (group `index-worker`): `ev:entity` `{type, id}` (`entity.upserted` / `entity.deleted`), `ev:fixture`
(any fixture event → re-index the fixture while live and refresh `isLive` on both canonical teams), `ev:play`
(`teamIds[]` → am_teams, `pitchId` → pitches; soft-deleted teams are removed).

## Copying the graph into another database

The ETL output lives in the graph dev database `pw_graph`. Two ways to reproduce it:

1. **Dump/restore (fast, minutes)** — reference tables only:
   ```
   docker exec pitchworld-postgres-1 pg_dump -U pw -d pw_graph --data-only \
     -t countries -t leagues -t venues -t teams -t players -t coaches -t player_career -t coach_career -t league_teams \
     > graph-data.sql
   docker exec -i pitchworld-postgres-1 psql -U pw -d <target_db> < graph-data.sql
   ```
   (target must be migrated and have empty reference tables; then run `match`, `layout`, `index-worker rebuild` against it.)
2. **Re-run from cache (no network)**: `DATABASE_URL=…/<target_db> pnpm --filter @pw/graph-builder build:graph -- --skip-fetch=true`
   then `pnpm --filter @pw/index-worker rebuild`.

## Discover (v2) — replaces the Explore world graph

`/discover/players/:id`, `/discover/teams/:id`, `/discover/featured`, `/discover/connect` (see `docs/API_DISCOVER.md`,
DECISIONS D1–D11). The connect path finder keeps the dated career stints in memory in the api process (loaded from
Postgres in ~5 s at start, ~130 MB). Measure it with:

```
DATABASE_URL=postgres://pw:pw@localhost:5432/<db> pnpm --filter @pw/api exec tsx scripts/connect-latency.ts 5 [--http=http://localhost:3700]
```

`/graph/manifest` and `/graph/neighborhood` are deprecated (kept until the web Explore page is removed).
