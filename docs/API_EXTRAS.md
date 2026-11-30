# Extras API (PLAN_V2 §5) — for the frontend workstream

All routes are mounted bare and under `/api`. Every route requires a session (401 otherwise). Writes are rate-limited
60/min/user. Errors use the usual envelope `{ "error": { "code", "message", "details?" } }`.
Types: `packages/contracts/src/extras.ts` (`import { … } from "@pw/contracts"`). i18n namespace: `extras`
(module names, bib colours, item kinds, heat labels, prayer names, notifications).

**Live refresh:** every write emits `play.changed` on `rt:user:{id}` to the affected users with
`kind` = `extras.costs.changed` | `extras.poll.changed` | `extras.items.changed` | `extras.layout.changed`.
The payload has no gameId field (PlayChangedPayload is shared) — refetch the open extras queries of that kind.

**Authorisation:** "participant" = game organizer / group (co-)organizer / player with status `in` or `waitlist`.
"organizer" = game organizer or organizer/co-organizer of the game's group. Group polls: members vote, group
(co-)organizers manage. Not allowed → `403 FORBIDDEN`.

Module ids: `fairTeams`, `weather`, `prayerTimes`, `costSplitter`, `bestDayPoll`, `whoBrings`.

---

## Tray layout

`GET /me/extras-layout` → defaults until saved:
```json
{ "surfaces": { "playHome": ["weather", "prayerTimes"], "gamePage": ["fairTeams", "weather", "costSplitter", "whoBrings"] },
  "isDefault": true, "updatedAt": null }
```
`PUT /me/extras-layout` body `{ "surfaces": { "playHome": ModuleId[], "gamePage": ModuleId[] } }` (order = display order).
Allowed on `playHome`: `weather`, `prayerTimes`, `bestDayPoll`, `fairTeams`; on `gamePage`: all six. No duplicates.
Invalid → 400 `VALIDATION`. Returns the saved layout with `isDefault: false`.
`DELETE /me/extras-layout` → back to defaults.
Constants for the UI: `EXTRAS_MODULES`, `SURFACE_MODULES`, `DEFAULT_EXTRAS_LAYOUT`.

## 1. Fair teams (stateless)

`POST /extras/fair-teams`
```json
{ "players": [{ "id": "u1", "position": "GK", "level": 4 }, { "id": "u2" }, …], "seed": 1234 }
```
`position` ∈ `GK|DF|MF|FW|ANY` (default ANY), `level` 1–5 (default 3), 2–40 players, ids unique. Omit `seed` to
shuffle; send the returned seed back to reproduce. "Reshuffle" = new seed.
```json
{ "seed": 1234, "levelDiff": 0,
  "sides": [
    { "bib": "orange", "playerIds": ["u1", "u7", …], "totalLevel": 15, "positions": { "GK": 1, "DF": 2, "MF": 1, "FW": 1, "ANY": 0 } },
    { "bib": "white",  "playerIds": ["u2", …],       "totalLevel": 15, "positions": { … } } ] }
```
Same function is exported (`fairTeams(players, seed)`) for client-side previews / the games split.
Bib label: `t("extras:bib." + bib)`.

## 2. Heat & weather

`GET /extras/weather?lat=29.33&lng=48.08&at=2026-11-30T12:00:00%2B03:00` (`at` within −1 … +15 days)
```json
{ "at": "2026-11-30T09:00:00.000Z", "hourStartsAt": "2026-11-30T09:00:00.000Z", "timezone": "Asia/Kuwait",
  "temperatureC": 44.6, "feelsLikeC": 44.0, "windKmh": 11.2, "precipitationChancePct": 0,
  "sunrise": "2026-11-30T03:23:00.000Z", "sunset": "2026-11-30T13:49:00.000Z",
  "heatRisk": "caution",
  "coolerSlots": [ { "startsAt": "2026-11-30T03:00:00.000Z", "temperatureC": 41.0, "feelsLikeC": 41.3, "heatRisk": "caution" }, … ],
  "source": "open-meteo" }
```
`heatRisk` on max(air, feels-like): `none` < 38 °C ≤ `caution` < 45 °C ≤ `danger` (`t("extras:heat." + heatRisk)`).
`coolerSlots`: up to 3 whole hours the same local day, 06:00–23:00 local, not in the past, ≥ 2 °C cooler, coolest
first — only when `heatRisk ≠ none`. Upstream down → 503 `UNAVAILABLE` (hide the card).

## 3. Prayer times

`GET /extras/prayer-times?lat=29.33&lng=48.08&date=2026-11-30[&country=KW]`
```json
{ "date": "2026-11-30", "timezone": "Asia/Kuwait", "method": { "id": 9, "name": "Kuwait" },
  "times": [ { "name": "Fajr", "local": "05:00", "at": "2026-11-30T02:00:00.000Z" },
             { "name": "Dhuhr", "local": "11:36", "at": "2026-11-30T08:36:00.000Z" },
             { "name": "Asr", "local": "14:30", "at": "2026-11-30T11:30:00.000Z" },
             { "name": "Maghrib", "local": "16:49", "at": "2026-11-30T13:49:00.000Z" },
             { "name": "Isha", "local": "18:10", "at": "2026-11-30T15:10:00.000Z" } ],
  "sunrise": "2026-11-30T03:23:00.000Z", "source": "aladhan" }
```
Method: Kuwait 9, Turkey 13 (Diyanet), otherwise 3 (MWL); country from `country` or from the coordinates.

`GET /extras/prayer-clash?lat=29.33&lng=48.08&start=2026-11-30T14:00:00%2B03:00&durationMin=90`
```json
{ "start": "2026-11-30T11:00:00.000Z", "end": "2026-11-30T12:30:00.000Z", "timezone": "Asia/Kuwait",
  "method": { "id": 9, "name": "Kuwait" },
  "clashes": [ { "name": "Asr", "local": "14:30", "at": "2026-11-30T11:30:00.000Z" } ], "clear": false }
```
A prayer clashes when `start ≤ at < end`. Windows over midnight load both local days.

## 4. Cost splitter (cash on the spot, nothing is charged)

`GET /extras/games/:gameId/costs` (participants)
```json
{ "gameId": "…", "configured": true, "mode": "total", "amountMinor": 10000, "currency": "KWD", "note": "Pitch 10 KD",
  "totalMinor": 10000, "collectedMinor": 3333, "outstandingMinor": 6667, "canEdit": false, "updatedAt": "…",
  "players": [ { "userId": "…", "displayName": "Organizer", "shareMinor": 3334, "paid": false, "paidAt": null },
               { "userId": "…", "displayName": "Player One", "shareMinor": 3333, "paid": true, "paidAt": "…" } ] }
```
Not configured yet → `configured: false`, `mode/amountMinor/currency/totalMinor: null`, `shareMinor: null`.
Players = confirmed (`in`) players in join order. `mode: "total"` splits the total (first `total mod n` players carry
one extra minor unit); `mode: "per_player"` → everyone pays `amountMinor`, `totalMinor = amountMinor × n`.
Format with `formatMoney(minor, currency, locale)`.

`PUT /extras/games/:gameId/costs` (organizers) → same DTO
```json
{ "mode": "total", "amountMinor": 10000, "currency": "KWD", "note": "Pitch 10 KD", "players": [{ "userId": "…", "paid": true }] }
```
`players` optional (sets paid flags; must be confirmed players, else 400).
`PUT /extras/games/:gameId/costs/players/:userId` body `{ "paid": true }` (organizers) — tick one player.
Players cannot mark themselves paid. `DELETE /extras/games/:gameId/costs` (organizers) clears config + ticks.

## 5. Best-day poll (game or group)

`POST /extras/polls` (organizers) → 201 `PollDTO`
```json
{ "scope": "game", "scopeId": "<gameId|groupId>", "title": "Next week",
  "options": [ { "startsAt": "2026-12-03T19:00:00+03:00", "durationMin": 90 }, { "startsAt": "2026-12-04T19:00:00+03:00" } ] }
```
2–7 options, distinct, in the future; stored in date order. Members get a notification
(`extras:notify.pollCreated.*`, url `/play/games/:id` or `/play/groups/:id`).

`GET /extras/polls?scope=game&scopeId=…` → `PollDTO[]` (newest first, max 20) · `GET /extras/polls/:id` → `PollDTO`
```json
{ "id": "…", "scope": "game", "scopeId": "…", "title": "Next week", "status": "open", "createdBy": "…",
  "createdAt": "…", "closedAt": null, "voterCount": 2, "canManage": false, "winningOptionId": "<opt>",
  "options": [ { "id": "<opt>", "startsAt": "2026-12-03T16:00:00.000Z", "durationMin": 90, "votes": 2,
                 "voters": [ { "userId": "…", "displayName": "Player One" } ], "mine": true } ] }
```
`winningOptionId` while open = most votes (tie → earliest; null with no votes); once closed = the stored result.

`PUT /extras/polls/:id/vote` body `{ "optionIds": ["<opt>", …] }` — replaces my votes (multi-select; `[]` withdraws).
Closed poll → 409 `INVALID_STATE`. Unknown option → 400.
`POST /extras/polls/:id/close` body `{ "winningOptionId"?: "<opt>" }` (organizers; default = current leader) →
members notified (`extras:notify.pollClosed.*`). Closing twice → 409.
`DELETE /extras/polls/:id` (organizers) → `{ "ok": true }`.

## 6. Who brings what

`GET /extras/games/:gameId/items` (participants)
```json
{ "gameId": "…", "canEdit": false,
  "items": [ { "id": "…", "kind": "ball", "label": null, "quantity": 2, "claimedBy": { "userId": "…", "displayName": "Player One" },
               "claimedAt": "…", "createdAt": "…" } ] }
```
`kind` ∈ `ball|bibs|cones|water|first_aid|pump|custom` (`t("extras:item." + kind)`; show `label` for custom).
`POST /extras/games/:gameId/items` (organizers) body `{ "kind": "custom", "label": "Speaker", "quantity": 1 }` → 201
(label required for custom; max 30 items). `DELETE /extras/games/:gameId/items/:itemId` (organizers).
`POST …/items/:itemId/claim` (participants) — 409 `CONFLICT` if someone else already claimed it (idempotent for me).
`POST …/items/:itemId/unclaim` — the claimant or an organizer. All return `GameItemsDTO`.
