# Groups & games API (v2 Phase B backend)

Casual **groups** and pickup **games** — "start a team, maybe just once; play among ourselves or against another
group; pick a place (the beach); everyone nearby sees it; people ask to join; the admin adds and removes players".
Spec: `docs/PLAN_V2.md` §2. Decisions: `docs/DECISIONS.md` → *v2 Phase B (backend)*.

- Types + Zod schemas: `packages/contracts/src/{groups,games}.ts` (import from `@pw/contracts`).
- Code: `apps/api/src/modules/groups/**`, `apps/api/src/modules/games/**` (games, people, jobs).
- Tables: `packages/db/src/schema/groups.ts`, migration `packages/db/drizzle/0001_v2_groups_games.sql`.
- The v1 Play API (`/am/*`, challenges, pitches, reservations, Owner Console) is unchanged and keeps working.

All routes require a session cookie (`401 UNAUTHENTICATED` otherwise) and exist both bare and under `/api`.
Writes are rate limited (60/min/user). Errors are `{ "error": { "code", "message", "details?" } }`.

## Conventions

| Thing | Rule |
|---|---|
| Ids | UUID strings. |
| Times | ISO-8601 UTC (`startsAt`). Every game also returns `timezone`, `localDate`, `localTime` (Latin digits) for display. |
| Money | `cost.perPlayerMinor` in minor units of `cost.currency` (KWD has 3 decimals: `500` = 0.500 KWD). Paid on the spot — no in-app payment. |
| Distances | `distanceKm` rounded to 0.5 km. |
| Privacy | Groups show `areaPoint` (home area snapped to a 0.02° grid, ~2 km) — never a stored point. People are shown with area label + rounded distance only. Game places are public meeting places: pitch address or the custom pin (stored at 4 decimals). |
| Avatars | `avatarSeed` (stable number per user) — render a generated avatar / monogram from it + `displayName`. |
| Ratings | None. A player's self-rated level (1–5) is only used by the team splitter and only returned to that player. |
| Realtime | Every write emits `play.changed` to `rt:user:{id}` of every affected user (WS room `user`), with `kind` (below), `gameId`, `groupIds`. Refetch `["play", …]` queries on it; poll as fallback. Notifications arrive as `user.notification` with `titleKey`/`bodyKey` = `play:notify.<key>.title|body`. |

### Error codes added (additive in `packages/contracts/src/errors.ts`)

| Code | HTTP | When |
|---|---|---|
| `NOT_ORGANIZER` | 403 | Organizer / co-organizer (or game organizer) only. |
| `LAST_ORGANIZER` | 409 | Removing/demoting the group organizer, or removing a game's organizer from their game. |
| `ALREADY_MEMBER` | 409 | Already a member (group) / already `in` (game add). |
| `ALREADY_IN_CLUB` | 409 | `club` groups keep the v1 one-team rule: a user is in at most one club group. |
| `GAME_FULL` | 409 | Organizer adds a player to a full game (raise `maxPlayers` or remove someone). |
| `GAME_CLOSED` | 409 | Game cancelled, done or already started. |

Also used: `VALIDATION` (400), `NOT_FOUND` (404), `FORBIDDEN` (403), `INVALID_STATE` (409), `SLOT_IN_PAST` (400), `LEADER_MUST_TRANSFER` (400).

---

## Groups

Roles: `organizer` (exactly one) · `co_organizer` (any number) · `player`. "Organizers" below = organizer + co-organizers.
`kind`: `casual` (default; a user can be in any number) or `club` (one club per user). `visibility`: `public` (listed nearby,
members visible to everyone) or `invite_only` (not listed; roster for members only).

| Method & path | Who | Body / query | Returns |
|---|---|---|---|
| `POST /groups` | anyone | `{ name, shortCode?, visibility?, kind?, description?, home?, homeLabel? }` (home defaults to the creator's home area) | `201 GroupDetail` |
| `GET /groups/nearby` | anyone | `lat, lng, radiusKm=15 (0.5–50), q?, limit=50` — public, non-deleted, nearest first | `GroupSummary[]` |
| `GET /groups/mine` | member | — | `GroupSummary[]` |
| `GET /groups/:id` | anyone | — | `GroupDetail` |
| `PATCH /groups/:id` | organizers | any of `name, shortCode, visibility, kind, description, home, homeLabel` (`kind: "club"` = "make it a real team": every member must be free of other clubs) | `GroupDetail` |
| `DELETE /groups/:id` | organizer | — soft delete; pending requests cancelled; the group's upcoming games cancelled (players notified) | `{ deleted, id, cancelledGames }` |
| `POST /groups/:id/join-requests` | non-member | `{ message? }` (idempotent while pending) | `201 { id, status, message }` |
| `DELETE /groups/:id/join-requests` | requester | — cancel my pending request | `{ id, status: "cancelled" }` |
| `POST /groups/:id/join-requests/:requestId` | organizers | `{ action: "accept" \| "decline" }` | `GroupDetail` |
| `POST /groups/:id/members` | organizers | `{ userId }` — add directly (from people search / nearby) | `201 GroupDetail` |
| `DELETE /groups/:id/members/:userId` | organizers | — co-organizers can't remove co-organizers; nobody removes the organizer (`LAST_ORGANIZER`) | `GroupDetail` |
| `PATCH /groups/:id/members/:userId` | organizer | `{ role: "co_organizer" \| "player" }` (promote / demote) | `GroupDetail` |
| `POST /groups/:id/transfer-ownership` | organizer | `{ userId }` (member) — old organizer becomes co-organizer | `GroupDetail` |
| `POST /groups/:id/leave` | member | — organizer leaving: longest-serving co-organizer takes over; none → `LEADER_MUST_TRANSFER`; last member → group soft-deleted | `{ left, groupDeleted, newOrganizerId }` |
| `GET /groups/:id/invite` | member | — | `{ inviteCode, inviteUrl }` |
| `POST /groups/:id/invite/regenerate` | organizers | — old code stops working | `{ inviteCode, inviteUrl }` |
| `POST /groups/join` | anyone | `{ inviteCode }` (8 chars, case-insensitive; idempotent for members) | `GroupDetail` |

`inviteUrl` = `${PUBLIC_BASE_URL}/play/groups/join/{code}` — the web app should route it to `POST /groups/join`. A QR code is
just this URL.

```jsonc
// GroupSummary (GET /groups/nearby?lat=29.3405&lng=48.0283&radiusKm=10)
{ "id": "…", "name": "Salmiya Beach Kickabout", "shortCode": "SBK", "crestSeed": 472045794, "kind": "casual", "visibility": "public",
  "homeLabel": "Salmiya", "areaPoint": { "lat": 29.34, "lng": 48.08 }, "distanceKm": 6, "memberCount": 5,
  "myRole": null, "nextGameAt": "2026-11-30T14:00:00.000Z" }

// GroupDetail = GroupSummary + …
{ "description": "Weekly games on the sand by the flag…", "createdAt": "…",
  "organizer": { "userId": "…", "displayName": "يوسف المطيري", "avatarSeed": 906699284 },
  "members": [{ "userId": "…", "displayName": "…", "avatarSeed": 1, "role": "organizer", "joinedAt": "…", "positions": ["MF"] }],
  "inviteCode": "VPTEQJ8N", "inviteUrl": "http://localhost:8080/play/groups/join/VPTEQJ8N",   // members only, else null
  "joinRequests": [{ "id": "…", "userId": "…", "displayName": "Marco Ferreira", "avatarSeed": 5, "message": "Can I join?…", "createdAt": "…" }], // organizers only
  "myJoinRequest": null, "upcomingGames": [/* GameSummary */], "pastGameCount": 0, "deleted": false }
```

---

## Games

- **Place**: `{ "kind": "pitch", "fieldId", "reservationId"? }` (a listed pitch field; with a reservation of mine the time comes
  from it) **or** `{ "kind": "custom", "location": { lat, lng }, "name": "Salmiya beach by the flag" }` (needs `timezone`).
- **type**: `open` (anyone nearby joins until full — default without a group), `internal` (we play among ourselves — default
  with `groupId`), `vs_group` (against `opponentGroupId`; host group = side A, opponent = side B).
- Group games (`groupId`) can only be created by that group's organizers. Any user can create an open game without a group.
- **format** `F5 | F6 | F7 | F8 | F11 | any`; `maxPlayers` defaults to both sides (F5 → 10, any → 14), `minPlayers` to 70 %.
- **level** `casual | mixed | competitive`; **visibility** `public | invite_only` (invite-only games are not listed but open by link).
- **status** `scheduled → full ⇄ scheduled`, `cancelled`, `done` (job, after the end).
- **Player status** `in | waitlist | requested | invited | declined | left | removed`.

### Who joins how (`POST /games/:id/join`)

| Viewer | open + public | internal / vs_group / invite-only |
|---|---|---|
| member of the game's group(s), organizers, invited users | instant | instant |
| anyone else | instant | `requested` (organizers approve) |
| removed by an organizer | `requested` | `requested` |

"Instant" = `in` while there is room, else `waitlist`. The game row is locked (`SELECT … FOR UPDATE` in `retryTx`), so
concurrent joins for the last spot give exactly one `in`. Leaving (or being removed / max raised) promotes the waitlist in queue order.
Every summary carries `joinMode` = what `join` would do for the viewer now: `instant | waitlist | request | closed`.

| Method & path | Who | Body / query | Returns |
|---|---|---|---|
| `POST /games` | anyone (group games: organizers) | `CreateGameBody` (below) | `201 GameDetail` |
| `GET /games/nearby` | anyone | `lat, lng, radiusKm=15, from?, to? (default now…+14 d), format?, level?, type?, freeSpots? (true → not full), limit=50` — public games, not of invite-only/deleted groups; soonest first | `GameSummary[]` |
| `GET /games/mine` | — | `past=false` — games I organize, am in/waitlisted/requested/invited, or of my groups (upcoming incl. started < 3 h ago); `past=true` → earlier ones | `GameSummary[]` |
| `GET /games/:id` | anyone with the id/link | — | `GameDetail` |
| `PATCH /games/:id` | organizers | any of `title, startsAt, durationMin, timezone, place, format, maxPlayers, minPlayers, costPerPlayerMinor (null = free), currency, level, visibility, recurrence (null = stop), note`. Time/place changes notify players (`game.changed`). `maxPlayers` below the current `in` count → `INVALID_STATE`; raising it promotes the waitlist. | `GameDetail` |
| `POST /games/:id/cancel` | organizers | `{ reason? }` | `GameDetail` |
| `POST /games/:id/join` | anyone | `{ message?, position?, selfLevel? (1–5) }` — idempotent | `{ status, game: GameDetail }` |
| `POST /games/:id/leave` | attached player | — (`invited` → `declined`, else `left`; cancels a request too) | `{ status, game: GameDetail }` |
| `POST /games/:id/requests/:userId` | organizers | `{ action: "accept" \| "decline" }` (accept → `in` or `waitlist`) | `GameDetail` |
| `POST /games/:id/players` | organizers | `{ userId, side?, position? }` → `in` (`GAME_FULL` if full) | `201 GameDetail` |
| `DELETE /games/:id/players/:userId` | organizers | — status `removed`; the organizer can't be removed | `GameDetail` |
| `POST /games/:id/invite` | organizers | `{ userIds: [1–20] }` → status `invited` + notification | `{ invited: [], skipped: [] }` |
| `PATCH /games/:id/players/:userId` | organizers (any field but `selfLevel`) / the player (own `position`, `selfLevel`) | `{ side?: "A"\|"B"\|null, position?, selfLevel? }` | `GameDetail` |
| `POST /games/:id/split` | anyone who can see it (save: organizers) | `{ seed?, save=false }` — not for `vs_group` | `SplitTeamsDTO` |
| `POST /games/:id/make-group` | the game's organizer | `{ name, shortCode?, visibility?, description?, includeWaitlist=false }` — game must have no group | `201 GroupDetail` |

```jsonc
// POST /games — casual game at a beach pin
{ "title": "Beach kickabout", "startsAt": "2026-12-04T14:00:00Z", "durationMin": 90, "timezone": "Asia/Kuwait",
  "place": { "kind": "custom", "location": { "lat": 29.3402, "lng": 48.0899 }, "name": "Salmiya beach by the flag" },
  "format": "F7", "maxPlayers": 14, "level": "casual", "costPerPlayerMinor": 500, "currency": "KWD",
  "visibility": "public", "recurrence": { "weekly": true, "until": "2027-03-01" }, "note": "Bring white & dark shirts",
  "organizerPlays": true, "position": "MF" }
// group game:        + "groupId": "…"                          (type defaults to "internal")
// vs another group:  + "groupId": "…", "type": "vs_group", "opponentGroupId": "…"
// at a listed pitch: "place": { "kind": "pitch", "fieldId": "…", "reservationId": "…optional" }  (timezone from the pitch)
```

```jsonc
// GameDetail (GET /games/:id as the organizer) — GameSummary fields first
{ "id": "7a41…", "title": "Beach kickabout by the flag", "type": "internal", "format": "F7", "level": "casual",
  "visibility": "public", "status": "scheduled", "startsAt": "2026-11-30T14:00:00.000Z", "endsAt": "2026-11-30T15:30:00.000Z",
  "durationMin": 90, "timezone": "Asia/Kuwait", "localDate": "2026-11-30", "localTime": "17:00",
  "place": { "kind": "custom", "name": "Salmiya Beach by the flag", "location": { "lat": 29.3402, "lng": 48.0899 }, "pitch": null, "field": null },
  "distanceKm": 1.5,
  "counts": { "in": 5, "waitlist": 0, "requested": 1, "max": 14, "min": 8, "freeSpots": 9 },
  "cost": null,                                   // or { "perPlayerMinor": 500, "currency": "KWD" }
  "group": { "id": "…", "name": "Salmiya Beach Kickabout", "shortCode": "SBK", "crestSeed": 472045794 }, "opponentGroup": null,
  "organizer": { "userId": "…", "displayName": "يوسف المطيري", "avatarSeed": 906699284 },
  "recurrence": { "weekly": true, "until": null }, "myStatus": "in", "canManage": true, "joinMode": "closed",
  // GameDetail extras
  "note": "Bring white and dark shirts. Water on us.", "createdAt": "…",
  "players": [{ "userId": "…", "displayName": "يوسف المطيري", "avatarSeed": 906699284, "status": "in", "side": null, "position": "MF",
                "isOrganizer": true, "queuedAt": "…", "message": "", "selfLevel": null }],          // in first, then waitlist in queue order
  "requests": [{ "userId": "…", "displayName": "Marco Ferreira", "status": "requested", "message": "Can I play this week?", "…": "…" }], // organizers (+ own row)
  "reservation": null,                            // { id, status } when linked to a pitch reservation
  "split": { "saved": false, "seed": null }, "seriesId": "7a41…" }
```

```jsonc
// POST /games/:id/split { "seed": 7 }  → SplitTeamsDTO
{ "seed": 7, "saved": false,
  "sides": { "A": [/* GamePlayerDTO */], "B": [/* GamePlayerDTO */] },
  "balance": { "A": { "size": 3, "level": 9, "positions": { "GK": 1, "DF": 1, "MF": 1, "FW": 0, "ANY": 0 } },
               "B": { "size": 3, "level": 10, "positions": { "GK": 1, "DF": 0, "MF": 1, "FW": 1, "ANY": 0 } } } }
```

**Split algorithm** (`splitTeams` in contracts, pure — the web can preview offline): players with status `in`; position =
the game row's position, else the first preferred position from the play profile, else `ANY`; level = game self-level, else
profile level, else 3. Seeded shuffle (mulberry32) of the id-sorted list, then order by position (GK, DF, MF, FW, ANY) and
level desc; each player goes to the smaller side, else the side with fewer of that position, else the lower level sum,
else a seeded coin. Sizes differ by ≤ 1, goalkeepers are spread first. Same players + seed ⇒ same sides. Default seed =
the saved one, else a hash of the game id. `save: true` writes `side` on every `in` player and notifies them (`game.teams`).

**Recurring games** (`recurrence.weekly`): the job `games.lifecycle` (every 60 s) creates the next occurrence once the current
one starts within 6 days — same local wall time a week later (DST-safe), same settings, organizer `in` if they played this one,
group members notified (`game.new`). Stops after `until`. Each occurrence is its own game (`seriesId` links them); cancelling one
does not stop the series — `PATCH { recurrence: null }` does.

---

## People

| Method & path | Body / query | Returns |
|---|---|---|
| `GET /people/nearby` | `lat, lng, radiusKm=10, position?, limit=50` — only users with "available to play" on (`users.available_as_guest`, set via `PATCH /me`) and a home area, within both the query radius and their own `guestRadiusKm` | `PersonNearbyDTO[]` `{ userId, displayName, avatarSeed, areaLabel, distanceKm, preferredPositions }` |
| `GET /people/search` | `q (≥ 2 chars), limit=10` — name search for "add player"; only people who opted in or already share a group/game with me | `PersonSearchDTO[]` `{ userId, displayName, avatarSeed, areaLabel }` |
| `GET /people/me/profile` | — | `{ preferredPositions, selfLevel, availableAsGuest }` |
| `PUT /people/me/profile` | `{ preferredPositions?: ["GK","DF"…] (≤ 4), selfLevel?: 1–5 \| null }` | same |

"Invite to game" from People = `POST /games/:id/invite { userIds }`.

---

## Realtime kinds & notifications

`play.changed` payload: `{ kind, userIds, teamIds: [], matchId: null, reservationId: null, pitchId: null, groupIds, gameId, notify }`.

| `kind` (play.changed) | Audience | Notification (`play:notify.*`) |
|---|---|---|
| `group.created / updated / deleted / joined / left / memberAdded / memberRemoved / promoted / demoted / ownership / inviteRegenerated / createdFromGame` | group members (+ the affected user) | `groupAdded`, `groupRemoved`, `groupPromoted`, `groupOwnership` where it applies |
| `group.joinRequest`, `group.joinRequest.cancelled` | requester + organizers | `groupJoinRequest` → organizers |
| `group.joinRequest.accept / .decline` | requester + members | `groupRequestApproved` / `groupRequestDeclined` → requester |
| `game.created` | organizer + group members | `gameNew` → group members |
| `game.vsGroup` | opponent group members | `gameVsGroup` → opponent organizers |
| `game.updated` | attached players + organizers | `gameChanged` when time/place changed |
| `game.cancelled` | attached players + organizers | `gameCancelled` |
| `game.joined`, `game.left`, `game.playerUpdated`, `game.done` | attached players + organizers (+ actor) | — |
| `game.requested` | requester + organizers | `gameJoinRequest` → organizers |
| `game.request.accept / .decline` | attached + requester | `gameRequestApproved` / `gameRequestDeclined` |
| `game.playerAdded`, `game.playerRemoved`, `game.invited` | attached + target | `gameAdded`, `gameRemoved`, `gameInvited` |
| `game.full` | attached | `gameFull` → organizers |
| `game.waitlistPromoted` | attached | `gameWaitlistPromoted` → promoted players |
| `game.teams` | attached | `gameTeams` → `in` players |
| `game.reminder` (job, ≤ 24 h before, once) | `in` players | `gameReminder` |
| `profile.updated` | self | — |

Notification `vars`: groups `{ group, name? }`; games `{ game, when, place, name?, group?, reason?, status? }` — `game` = title or
place name, `when` = game-local `"YYYY-MM-DD HH:MM"` (Latin digits). `url` = `/play/games/{id}` or `/play/groups/{id}`.

**Search indexing:** nothing new on `ev:entity`. Every write appends to `ev:play` with `groupIds` and `gameId` (new optional
fields of `PlayChangedPayload`); the index-worker ignores them today and can upsert public groups/games from them later
(`groups.visibility = 'public' and deleted_at is null`, `games.visibility = 'public'`).
