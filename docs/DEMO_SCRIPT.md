# Kickabout v2: 10-minute demo

Follows `docs/PLAN_V2.md`. Accounts are in `docs/DEMO_ACCOUNTS.md` and every password is `DEMO_PASSWORD`. App: `http://localhost:8080`.

**Honesty rule:** say which data is real and where it comes from. Matches are real (ESPN public API and TheSportsDB,
both unofficial or free and fine for a private showcase only). Careers come from Wikidata. Historic Moments use open
tracking datasets. All people, groups and games are fictional seed data.

**Status:** ✅ = the screen is on `main`. 🚧 = the backend is on `main` but the **screen is still being built in another
branch**. Rehearse 🚧 steps only once that screen is merged, and update this script if the wording changes.

## Pre-demo checklist (T − 30 min)

1. Stack up: `cd infra && docker compose --profile apps up -d`, then `docker compose --profile apps ps`. Every service
   should be *healthy* and `migrate` + `seed` should show *exited (0)*. `curl http://localhost:8080/api/readyz` should return `{"ok":true,…}`.
   Docker Desktop needs ≥ 6 GB of memory.
2. Fresh demo world: `docker compose --profile apps run --rm seed` (or `pnpm db:seed` on the host). Do it within 1 h of
   the demo, because open requests expire and the seeded times are relative to "now".
3. Real matches: open **Matches** once. Today should list ≥ 80 matches **with logos**. If logos are missing on this
   network, set `LOGO_FETCH_PROXY=https://wsrv.nl/?url={url}&w=256&output=png` in `.env` and run `up -d` again.
   `OPEN_SOURCES` must not be `off`.
4. Warm caches: Discover → Connect once (the first path load takes about 5 s while the api builds its graph). Then run
   Messi ↔ Ronaldo, check that the Kuwaiti player you plan to use resolves (e.g. Bader Al-Mutawa), and load 1 Historic Moment.
5. Extras: on any Kuwait game, check that the heat check and prayer times load. These need outbound access to
   api.open-meteo.com and api.aladhan.com. Check that the Open-Meteo and Aladhan credit lines are visible (`docs/ATTRIBUTIONS.md`).
6. Browser windows (Chrome, separate profiles or incognito):
   - **A** = `leader.salmiya@demo.local`, the organizer. Start in English and switch to Arabic in step 6.
   - **B** = `guest.hawalli@demo.local`, the player asking to join.
   - **C** = `owner.kuwait@demo.local`, the pitch owner.
   - **D** = a fresh incognito window, not logged in, for the first run.
7. Light theme in every window, browser zoom 100 %, notifications muted.

## Flow

| # | Min | Window · screen | What to show / say | Status |
|---|---|---|---|---|
| 1 | 0:00 | D · **Welcome** | First run in 3 steps: language → pick your area on the map (Salmiya) → "What do you want to do?" → **Play**. Coach marks point at Play, Matches and Search once. Say that every empty screen tells you the next step. | ✅ |
| 2 | 1:00 | A · **Play** home | Kuwait City map with public groups and open games as pins, plus a list ("Games near you", "Groups near you"). Filters: date, distance, format, level, free spots. | 🚧 |
| 3 | 1:45 | A · **Create game** | 4-step stepper. **When:** tomorrow 17:30. **Where:** drop a custom pin at **Salmiya Beach** (no booking needed). **Who:** *Internal*, max **10**. **Details:** Casual, no cost, note "bring white & dark shirts" → share link. Then **Add player** 6 times from the search → **7 / 10**. | 🚧 |
| 4 | 3:00 | B → A · **Game page** | B finds the game on the map → **Ask to join** with a short message. A sees the request appear instantly → **Approve**. The meter becomes **"8 / 10"** live in both windows, with no reload. | 🚧 |
| 5 | 3:45 | A · Game page | **Split teams**: balanced sides by position and self-rated level, reshuffle, bib colours. | 🚧 |
| 6 | 4:15 | A · **＋ Extras** tray | Drag in **Heat & weather check** (Open-Meteo, warns about Kuwait heat and suggests a cooler slot), then **Prayer times**. The clash flag shows when kick-off overlaps Maghrib. Move kick-off and the flag clears. Then **Who brings what**: B claims "ball" and A sees it live. Reorder a card with the keyboard. | 🚧 |
| 7 | 5:15 | A · Game page | **Make it a group**: the game's players become a new casual group with an invite link and QR. | 🚧 |
| 8 | 5:45 | A · **Matches** | Today's **real matches with logos**, grouped by competition, live first. Open settings and change the **primary view** to *Timeline*. The **secondary view** (Globe) is one tap away. Open a **match page**: logos, live minute, events, lineups, stats. | 🚧 |
| 9 | 7:00 | A · **Discover** | **How are they connected?** Messi ↔ Ronaldo gives a short animated chain through shared clubs and teammates. Then a **Kuwaiti player** (e.g. Bader Al-Mutawa) ↔ a famous name. Then **Historic Moments**: open one 2D replay and point at the attribution line. | 🚧 |
| 10 | 8:15 | C · **Owner Console** | Requests → the seeded *Jabriya Nights vs Gulf Road Rovers* request at **Gulf Breeze Five** → **Confirm**. The match flips to *Confirmed* at once, and both leaders' screens update live over the WebSocket. **Analytics**: occupancy heatmap, KWD revenue (3 decimals), no-show rate, missed demand. Payment happens at the venue. There are no in-app payments and no rankings. | ✅ (v1 console under the new theme; restyle 🚧) |
| 11 | 9:15 | A · **You** | Switch to **العربية**: the whole layout mirrors and the week starts on Saturday. Then turn on **dark mode** (system-aware toggle). Both themes pass the AA contrast check. | ✅ (shell, You, kit) / 🚧 (feature screens) |
| 12 | 9:45 | Wrap | Free data: open and key-less sources, with an optional paid provider kept behind a hard budget cap. en / tr / ar. Play is the home screen. | |

## If something goes wrong

- **No live matches right now:** stay on Today. Finished and upcoming matches still show logos and names. Or use the date strip and open yesterday's match page.
- **Logos missing:** see checklist step 3 (`LOGO_FETCH_PROXY`). Generated crests are the fallback, so nothing breaks.
- **Realtime down:** screens fall back to polling and show "Last updated hh:mm". Reload to show the change.
- **A request or game is in the wrong state:** run `docker compose --profile apps run --rm seed` (about 10 s) and reload.
- **Extras show "unavailable":** outbound network is blocked. Skip step 6 and show the "who brings what" card only.

The v1 15-minute script (Live globe, Explore graph, team challenges) is in git history before this commit.
