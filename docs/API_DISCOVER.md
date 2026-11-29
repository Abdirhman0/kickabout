# Discover API (v2 Phase D) — for the frontend workstream

Replaces the Explore world graph (PLAN_V2 §4). All routes are public, read-only, mounted bare and under `/api`.
Zod schemas + TS types: `packages/contracts/src/discover.ts` (`DiscoverPlayer`, `DiscoverTeam`, `DiscoverFeatured`,
`ConnectResponse`, …). Errors use the usual envelope `{error:{code,message,details?}}` (400 `VALIDATION`, 404 `NOT_FOUND`).

**Pickers:** use the existing search, `GET /api/search?q=<text>&types=player,team&limit=8` (or the prefixes `p:` / `t:`).
The hits' `id` go straight into the routes below. Coaches also show up in the Players group, but they have no career
graph, so filter `type === "player"` in the connect picker.

**Logos:** `logoUrl` is a club's own logo, or else the logo of a live-data team linked to it by `entity_xref`
(Phase C ESPN/TheSportsDB logos show up here once they are ingested and matched). `null` → draw the generated crest.

**Years:** the season is named by its starting year (2024 = 2024/25). `years` labels are already formatted:
`"2014–2021"`, `"2023–"` (still there), `"2015"` (start = end), `null` (undated).

---

## `GET /discover/players/:id`

A player profile with the career as a timeline: dated stints oldest → newest, undated stints last. `current` marks the
open stint at `currentTeam`. `totals.apps` / `totals.goals` are `null` when no stint has numbers.

```json
{
  "id": "9c951c64-…", "name": "Dries Mertens", "fullName": "Dries Mertens", "wikidataQid": "Q11954",
  "position": "MF", "nationalityIso2": "BE", "nationality": { "iso2": "BE", "name": "Belgium" },
  "birthDate": "1987-05-06", "age": 39, "heightCm": 169, "notability": 57,
  "currentTeam": null,
  "career": [
    { "team": { "id": "ee31e7c2-…", "name": "KAA Gent", "shortName": "KG", "countryIso2": "BE", "logoUrl": null, "notability": 59 },
      "start": 2005, "end": 2006, "years": "2005–2006", "current": false, "apps": 0, "goals": 0, "source": "wikidata" },
    { "team": { "name": "AGOVV Apeldoorn", "…": "…" }, "start": 2006, "end": 2009, "years": "2006–2009", "current": false, "apps": 108, "goals": 30, "source": "wikidata" }
  ],
  "totals": { "clubs": 7, "apps": 648, "goals": 221 }
}
```

## `GET /discover/teams/:id?season=2024`

A club profile. `:id` may be a provider (live) team: `canonicalId` is the Wikidata club the data comes from.
`season` defaults to the newest season with squad data (`seasons[0]`). `squad` is grouped by position (each group:
most notable first). `arrivals` / `departures` compare with `previousSeason`. `otherTeam` is the club a player came
from or went to. They are empty when the previous season has no data. `coaches` lists the newest first.

```json
{
  "id": "ca7f2ee9-…", "canonicalId": "ca7f2ee9-…", "name": "Galatasaray S.K.", "shortName": "GS", "countryIso2": "TR",
  "logoUrl": null, "notability": 93, "wikidataQid": "Q495299", "country": { "iso2": "TR", "name": "Turkey" }, "founded": 1905,
  "league": { "id": "dead2aa4-…", "name": "Süper Lig", "shortName": null, "countryIso2": "TR", "tier": 1 },
  "venue": { "id": "b9a8f38e-…", "name": "Rams Park", "city": "Sarıyer", "capacity": 52652 },
  "primaryColor": null,
  "seasons": [2026, 2025, 2024, 2023, 2022, "…"], "season": 2024, "previousSeason": 2023, "squadSize": 28,
  "squad": {
    "GK": [{ "id": "e03d2059-…", "name": "Fernando Muslera", "position": "GK", "nationalityIso2": "UY", "birthDate": "1986-06-16", "notability": 57, "start": 2011, "end": 2025, "apps": 443, "goals": 2 }],
    "DF": ["…"], "MF": ["…"], "FW": [{ "name": "Mauro Icardi", "start": 2023, "end": 2026, "apps": 72, "goals": 43, "…": "…" }], "UNK": ["…"]
  },
  "arrivals": [{ "id": "4d598a08-…", "name": "Serge Aurier", "position": "DF", "otherTeam": { "name": "Nottingham Forest F.C.", "…": "…" }, "…": "…" }],
  "departures": [{ "name": "Patrick van Aanholt", "otherTeam": { "name": "Sparta Rotterdam", "…": "…" }, "…": "…" }],
  "coaches": [
    { "coach": { "id": "8d04b6ff-…", "name": "Okan Buruk", "nationalityIso2": "TR" }, "start": 2022, "end": null, "years": "2022–", "current": true },
    { "coach": { "name": "Domènec Torrent", "…": "…" }, "start": 2022, "end": 2022, "years": "2022", "current": false }
  ]
}
```

## `GET /discover/featured?countries=KW,TR,GB&limit=8`

Content for empty search states. The default countries are `KW,TR,GB,ES,DE,IT,FR,NL,PT,SA`. `limit` is 1–24, default 8.
`players` are the most notable players who have a current club (all countries). `teams` are the most notable clubs.
`countries[]` has the top clubs plus top players of that nationality: active players first, then retired legends
(Kuwait has little data with current clubs). `pairs` are ready-made "How are they connected?" examples; a pair is
left out when one of its players is missing from the data. Cached for 10 min on the server.

```json
{
  "generatedAt": "2026-11-29T17:22:44.815Z",
  "players": [{ "id": "8a7c02aa-…", "name": "Lionel Messi", "position": "MF", "nationalityIso2": "AR", "birthDate": "1987-06-24", "notability": 228,
                "currentTeam": { "id": "27d1f78e-…", "name": "Inter Miami CF", "shortName": "IM", "countryIso2": "US", "logoUrl": null, "notability": 64 } }],
  "teams": [{ "id": "c7b022dc-…", "name": "FC Barcelona", "shortName": "FCB", "countryIso2": "ES", "logoUrl": null, "notability": 155 }],
  "countries": [{ "country": { "iso2": "KW", "name": "Kuwait" },
                  "teams": [{ "name": "Kuwait SC", "…": "…" }, { "name": "Al-Arabi SC", "…": "…" }],
                  "players": [{ "name": "Bader Al-Mutawa", "currentTeam": null, "…": "…" }] }],
  "pairs": [{ "from": { "type": "player", "id": "8a7c02aa-…", "name": "Lionel Messi", "logoUrl": null },
              "to":   { "type": "player", "id": "8e136c6a-…", "name": "Cristiano Ronaldo", "logoUrl": null } }]
}
```

## `GET /discover/connect?from=<id>&to=<id>&maxHops=6&alternatives=2`

"How are they connected?" `from` / `to` are player **or** team uuids (a provider team resolves to its Wikidata club).
Two players are linked when they were at the same club **in overlapping seasons**. The response is the shortest chain.

| param | default | range |
|---|---|---|
| `maxHops` | 6 | 1–8 |
| `alternatives` | 2 | 0–2 (other shortest chains through different players) |

* `path.nodes` alternate player → club → player … from → to. Each club node carries the seasons the two players next to
  it shared (`years`, `yearFrom`, `yearTo`; `yearTo: null` = they are still there together).
* A **club endpoint** is the first/last node itself, so there is no extra link club next to it. Its `years` are the
  neighbouring player's spell there. Club → club = `[club] → player → [club]` (2 hops). Player → club where the player
  played there = 1 hop.
* `hops` = number of "same club at the same time" links (Messi → [Barça] → Piqué → [Man Utd] → Ronaldo = 2).
* Intermediate players must have notability ≥ `notabilityFloor` (Wikidata sitelinks). The server tries 15, then 5,
  then 0, and stops at the first floor that finds a chain. Endpoints are always allowed.
* Not found → `found: false`, `path: null`, `alternatives: []` and a `reason`:
  `no_path_within_max_hops` (offer "try more hops" up to 8), `no_career_data` (one side has no dated stints), or
  `same_entity`.
* `tookMs` is the server time. Typical: 5–25 ms (p95 ≈ 25–40 ms on the full data). The first call after an api start can
  wait about 5 s while the career graph loads, and it is preloaded when the server starts listening.

```json
{
  "from": { "type": "player", "id": "fe36b18b-…", "name": "Mohamed Salah", "position": "MF", "nationalityIso2": "EG", "notability": 106 },
  "to":   { "type": "player", "id": "6dff8e76-…", "name": "Arda Güler", "position": "MF", "nationalityIso2": "TR", "notability": 65 },
  "found": true, "hops": 2, "maxHops": 6, "notabilityFloor": 15, "reason": null, "tookMs": 16.4,
  "path": { "hops": 2, "nodes": [
    { "type": "player", "id": "fe36b18b-…", "name": "Mohamed Salah", "position": "MF", "nationalityIso2": "EG", "notability": 106 },
    { "type": "club", "id": "be73702f-…", "name": "Chelsea F.C.", "shortName": "CHE", "countryIso2": "GB", "logoUrl": null, "yearFrom": 2014, "yearTo": 2015, "years": "2014–2015" },
    { "type": "player", "id": "7b963f20-…", "name": "Thibaut Courtois", "position": "GK", "nationalityIso2": "BE", "notability": 88 },
    { "type": "club", "id": "d5304d8f-…", "name": "Real Madrid Club de Fútbol", "shortName": "RM", "countryIso2": "ES", "logoUrl": null, "yearFrom": 2023, "yearTo": null, "years": "2023–" },
    { "type": "player", "id": "6dff8e76-…", "name": "Arda Güler", "position": "MF", "nationalityIso2": "TR", "notability": 65 }
  ] },
  "alternatives": [{ "hops": 2, "nodes": ["Salah", "[AS Roma 2015–2016]", "Rüdiger", "[Real Madrid 2023–]", "Arda Güler"] }]
}
```

Club endpoint (`from=<Galatasaray>&to=<Salah>`):

```json
{ "hops": 2, "nodes": [
  { "type": "club", "name": "Galatasaray S.K.", "years": "2013–2014", "…": "…" },
  { "type": "player", "name": "Didier Drogba", "…": "…" },
  { "type": "club", "name": "Chelsea F.C.", "years": "2014–2015", "…": "…" },
  { "type": "player", "name": "Mohamed Salah", "…": "…" }
] }
```

## Deprecated

`GET /graph/manifest` and `GET /graph/neighborhood/:id` (v1 Explore) still answer but send `Deprecation: true` and
`Link: </api/discover/connect>; rel="successor-version"`. They will be deleted once the web app drops the Explore page.
The other reference routes (`/teams/:id`, `/teams/:id/squad`, `/teams/:id/transfers`, `/players/:id`, `/leagues/:id`,
`/countries/:iso2`) are unchanged. They now also resolve logos through `entity_xref`.
