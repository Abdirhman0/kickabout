# PitchWorld — 15-minute investor demo

**Honesty rule (PLAN §15):** say clearly which parts are *replay* or *open datasets*. The REPLAY badge is always on and
cannot be turned off. No live provider key is configured, so the live module runs a **historical replay** of a real match
day (6 Feb 2016, 20 matches in 5 countries, StatsBomb Open Data) through the exact live pipeline.

Accounts: see `docs/DEMO_ACCOUNTS.md` (all passwords = `DEMO_PASSWORD`). Open the app at `http://localhost:8080`.

## Pre-demo checklist (T − 30 min)

1. Stack up and healthy: `cd infra && docker compose --profile apps up -d`, then `docker compose --profile apps ps`
   (every service *healthy*; `curl http://localhost:8080/api/readyz` → `{"ok":true,…}`).
   Docker Desktop memory ≥ 6 GB.
2. Fresh demo world: `pnpm db:seed` (open booking requests expire within 2 h — always re-seed shortly before).
3. Budget (only if a provider key is configured): Dev Panel → budget ≥ 40 auto + 10 manual left; schedule a
   **Showcase window** (start = demo start, 15 min). Without a key the panel says "No provider key configured" — fine.
4. Prepare the replay: log in as `admin@demo.local` → account menu → **Dev Panel** → Replay → historical `2016-02-06`,
   speed **6×** (a 90-minute match ≈ 16 min) → **Start** about 2 minutes before the demo so first goals land early.
5. Warm caches: open **Explore** once (graph download), click **Historic Moments** (top-left of the graph), press
   **Load replay** on 3 moments (first build ≈ 2 s; re-opening a clip in the same tab is instant), run one search
   (Ctrl K → "galatasaray"). Start the replay ≥ 30 s before step 2: the search index picks up replay fixtures within
   a few seconds.
6. Browser windows: **A** = `leader.salmiya@demo.local` (Arabic), **B** = `leader.hawalli@demo.local`,
   **C** = `owner.kuwait@demo.local`. Window **D** = `admin@demo.local` on Live (the main screen).
7. Optional: in window D enable notifications on **Following** and follow one replay team, for step 6.

## Flow

| # | Min | Screen | What to show / say |
|---|---|---|---|
| 1 | 0:00 | **Live → Globe** | Globe spins slowly; country borders + labels (Kuwait, Qatar, Bahrain visible). Replay dots across Europe, REPLAY badge. Wait for a goal: amber glow pulse + toast. Zoom in on a dot → mini scorebug → full card → stadium model. Quick-jump chip **Kuwait City**. |
| 2 | 2:00 | **Ctrl K** | Type `gs` → Galatasaray (synonyms + typo tolerance); then type a replay team → **Live now** group → Enter → camera flies to the stadium and the match drawer opens. |
| 3 | 3:30 | Drawer | **Overview** (goals with assists, cards, subs) → **Stats** → **Lineups** (formation grid) → **Pulse** (labelled *Approximate*: possession + momentum from real stat deltas, never fake player movement). Toggle **List** view: same data, dense scoreboard. |
| 4 | 5:00 | **Explore → Historic Moments** (link top-left of the graph) | Filter *Metrica Sports* + *Goal* (or SkillCorner) → **Load replay** → 2D tracking of all 22 players + ball, scrub, 0.5×/2×, names on. Point at the attribution line (open datasets). StatsBomb 360 = freeze frame. |
| 5 | 6:30 | **Explore** graph | World football graph (≈75k nodes, Wikidata CC0, 61 countries). Ctrl K → Galatasaray → Enter focuses the node (in Explore the palette focuses instead of navigating): neighbours bright, 2-hop dimmer, rest fades. Untick **All seasons** and move the **season** slider → squad and "direct connections" change. Side panel → **Open team page** (squad by season, arrivals/departures). |
| 6 | 8:30 | **Following** | Followed team cards; a goal in the replay arrives as an in-app toast (and Web Push if enabled). |
| 7 | 9:30 | **Play** (windows A/B/C) | A (Arabic, mirrored UI): team dashboard, availability toggle → `going/needed` meter updates in B without reload. **Nearby teams** map of Kuwait City → **Challenge** Hawalli Harbour → Night Turf Arena 3 → free slot (KWD price, 3 decimals) → send. B: toast → **Accept** → match *Awaiting pitch*. C: **Owner Console → Requests** shows it instantly → **Confirm** → A and B flip to *Confirmed* live. Mention: payment at the venue, no in-app payments, no rankings (abuse-prone). |
| 8 | 12:30 | **Owner Console** (C) | Night Turf Arena 3 → Calendar (requested / confirmed / blocks; the weekly *Tuesday league* booking is on **Cage B**), drag over free slots → *Phone booking* → Create block, Deals "fill empty slots", **Analytics**: occupancy heatmap, revenue estimate, no-show rate, **missed demand** (searches nearby with no free slot = the upsell for owners). |
| 9 | 14:00 | Wrap | Global by design: en / tr / ar (switch locale live), Kuwait/Turkey/UK seed. $0 data budget: free tiers + open datasets; budget ledger hard-caps provider calls at 100/day. |

## If something goes wrong

- **Globe fails** (WebGL lost) → the page falls back to List view automatically; press **Retry globe** or keep going in List.
- **No goals yet** → Dev Panel → stop and restart the replay at **60×** for a quick burst, then back to 6×.
- **Realtime down** → screens keep updating by polling (Live 30 s, Play 20 s) and show "Last updated hh:mm".
- **A booking already expired** → `pnpm db:seed` (10 s) and reload.
