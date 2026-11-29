# Plan v2 — make it friendly, make it ours

Status: **waiting for your approval.** Nothing below starts until you say go.
Order = order of importance. Each phase ends with tests green + a short demo note.

---

## 0. What you told me (the brief, in your words → what it means)

| You said | What I'll do |
|---|---|
| Functions are OK, UI not friendly for newcomers | New navigation, guided first run, plain-language labels, one obvious action per screen |
| Colours, buttons, animations, layout look like "AI slop" | Throw away the dark-green "Floodlight" look. New design system built from scratch with a real identity |
| Download UI Pro Max + needed UI skills, any library allowed | Install `ui-ux-pro-max` (GitHub `nextlevelbuilder/ui-ux-pro-max-skill`, MIT, ~9 MB) into the project's `.claude/skills/`; also use the installed `frontend-design` skill |
| Region → start a team → everyone sees it → play in a special area → see each other | Play becomes the **home** of the app: map + list of your area, groups, games, people |
| Admin adds/removes players, people ask to join | Group roles (organizer / co-organizer / player), join requests, invites, remove, leave |
| Teams can be one-off; play among ourselves, not only vs other teams; any place, e.g. the beach | New **Pickup game**: one-off or recurring, "split into two sides" internal match, custom location pin (beach, park, any spot) — booking a listed pitch is optional |
| Extra ideas: always-on core + 5–6 extras the user drags in from an "Extras" tray | Drag-and-drop **Extras tray** with 6 modules (§5) |
| Not enough games, no logos, wrong names (vs 365Scores) | New live data source with **100+ real matches/day, real logos, correct names** (§3) |
| Explore graph is useless — improve or remove | Remove the 75k-node hairball; replace with 3 useful tools built on the same data (§4) |
| Rename from "PitchWorld" | New name (§1.1) — you pick |
| List should be main, globe secondary, several views, user chooses primary/secondary | Matches page with 4 views; user pins **primary** and **secondary** view (§3.3) |

---

## 1. Phase A — New identity & design system (foundation, everything else depends on it)

### 1.1 Name — pick one (my pick first)
1. **Kickabout** — British/Gulf-friendly word for a casual game; fits the "play once, maybe twice" idea. Arabic: كيك أباوت / tagline "العب مع جماعتك".
2. **Fivesy** — playful, from five-a-side.
3. **Halfway** — "meet halfway", the halfway line.
4. **Sidelines** — watch + play.
(Final name goes into every string, title, manifest, logo, docs. Repo/package names stay `@pw/*` internally — invisible to users.)

### 1.2 Look & feel — direction "Matchday Paper" (not dark-neon)
- **Light by default**, real dark mode as a toggle (system-aware). Dark-green-on-black + neon accent is exactly the "AI" look — gone.
- **Palette** (warm, printed-programme feel):
  - Paper `#F5F2EA` · Card `#FFFFFF` · Ink `#16181A` · Muted ink `#5D6166` · Hairline `#E3DED2`
  - Brand: **Pitch green `#0F5B3A`** (deep, not neon)
  - Action: **Kit orange `#E4572E`** (primary buttons, "Join", "Create")
  - Live: **Red `#D7263D`** with a pulsing dot only when truly live
  - Info blue `#2B59C3`, Success `#1F8A4C`, Warning `#C98A12`
  - Dark mode: Night `#121413`, Card `#1B1E1C`, same brand hues lifted for contrast
  - Every pair checked AA by the existing contrast script (extended to both themes)
- **Type**: **Readex Pro** (one family that covers Latin + Arabic + Turkish properly → consistent in all 3 languages) for UI; **Big Shoulders Display** for scores, clocks and big numbers. Tabular numbers for scores.
- **Shape**: 10–14 px radii on cards, 999 px only on chips/avatars; soft single-layer shadows (no glow, no glass, no gradients-on-text).
- **Icons**: Phosphor icons (duotone where it helps) instead of default Lucide everywhere.
- **Motion** (Motion library, ex-Framer Motion): shared-element transitions (card → detail), spring sheets, list reorder animations, score "tick" on goals, skeletons that match real layout; all respect *reduce motion*.

### 1.3 Component kit (rebuilt in `packages/ui`, each with a Storybook-style demo page `/dev/ui`)
Button (primary / secondary / ghost / danger, loading state) · IconButton · Input / Textarea / Select / Combobox · DatePicker + TimePicker (locale-aware, Sat-start for Kuwait) · Segmented control · Tabs · Card · Sheet (bottom on mobile, side on desktop — Vaul) · Dialog · Toast (Sonner) · Avatar + AvatarStack · Badge / Chip · Team crest (real logo or generated) · Skeleton · Empty state with illustration-free guidance + action · Stepper (for create flows) · Map pin picker · Player row · Match row · Score block · Progress meter ("8/10 players") · Onboarding coach-marks · Language/theme switcher.

### 1.4 Navigation (simpler, newcomer-friendly)
Desktop top bar / mobile bottom bar with **4 tabs**:
1. **Play** (home) — your area, your groups, games near you
2. **Matches** — live & upcoming pro football
3. **Discover** — the replacement for Explore (§4) + Historic Moments
4. **You** — profile, groups, settings, language, theme
Owner Console stays in the account menu for owners; Dev Panel only in showcase builds.

### 1.5 First run
3-step welcome: choose language → pick your area on a map (or "use my location") → "What do you want to do?" (Play / Follow matches / Both). Coach-marks point at the 2–3 key buttons once. Every empty screen says what to do next in one sentence + one button.

**Acceptance A:** new kit + tokens in place, all existing screens restyled (no old Floodlight classes left), en/tr/ar + RTL correct, AA contrast in both themes, Lighthouse a11y ≥ 95.

---

## 2. Phase B — Play rebuilt around your idea (highest product value)

### 2.1 Core objects
- **Group** (replaces "team" as the main thing): name, crest, home area, visibility (public / invite-only), *casual by default*. A user can be in **many** groups (old "one team per user" rule dropped for casual groups; kept only for groups marked "Club team").
- **Game**: date/time, duration, place (**listed pitch** *or* **custom pin** — beach, park, anywhere, with a name like "Salmiya beach by the flag"), format (5/6/7/8/11-a-side or "just turn up"), max players, cost per person (optional, paid on the spot), skill level (Casual / Mixed / Competitive), **type**:
  - **Internal** — "we play among ourselves" (auto split into two sides)
  - **vs Group** — challenge another group (existing challenge flow, kept)
  - **Open** — anyone nearby can join until full
- **One-off or repeat** (weekly), and a group can be created *from* a game ("we liked it → make it a group").

### 2.2 Roles & actions
- Organizer (creator) / Co-organizer / Player / Guest.
- Organizer & co-organizers: **add player** (search, invite link, QR code), **remove player**, approve/decline **join requests**, promote co-organizer, transfer ownership, close/cancel game.
- Anyone: **ask to join** a group or a game (with optional message), leave, see who's in (avatars, positions).
- Everyone nearby can **see** public groups and open games on the map and in the list.

### 2.3 Screens
1. **Play home**: map of your area (top on desktop, collapsible sheet on mobile) + list: "Games near you", "Groups near you", "Your next game". Filters: date, distance, format, level, free spots.
2. **Create game** (4-step stepper, 30 seconds): when → where (pitch list *or* drop a pin) → who (internal / vs group / open, max players) → details (cost, level, note) → share link.
3. **Game page**: big date/place card, live "8 / 10 in" meter, player list with join/leave, request queue for organizers, directions button, chat-free comments line ("bring white & dark shirts").
4. **Group page**: members, upcoming games, past games, join requests, invite link/QR, settings.
5. **People near you** (opt-in "available to play"): avatars + area + positions, "invite to game".
6. Existing **pitches & booking** and **Owner Console** kept, restyled, linked from "where" step.

### 2.4 Rules kept from v1
Privacy (area labels + rounded distance, never exact homes), no rankings/ratings, no in-app payment, realtime updates (join/leave/requests appear instantly in every open window), notifications for requests/approvals/changes/reminders.

**Acceptance B:** E2E across 3 browsers: create casual game at a custom beach pin → others see it on map/list → request → organizer approves/removes → counts update live; internal split works; challenge flow still works; en/tr/ar.

---

## 3. Phase C — Matches: real data, real logos, list first

### 3.1 Data sources (all $0, no key)
- **ESPN public scoreboard API** (`site.api.espn.com/.../soccer/{league}/scoreboard`, verified today: 100+ matches/day across Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, Süper Lig, Eredivisie, Portugal, Brazil, Argentina, J-League, MLS, Saudi, UCL/UEL…), with **team logos, correct names, scores, minute, events, lineups, stats**.
- **TheSportsDB** (free test key) for gaps: Kuwaiti Premier League and other Gulf leagues + team badges.
- API-Football stays wired as an optional paid upgrade (budget ledger kept).
- Caveat recorded in DECISIONS: these are unofficial/free endpoints → fine for a private showcase, needs licensed data before a public launch.
- Polling: every 30 s for live leagues, 10 min otherwise, cached in Redis; same realtime pipeline → goals still pop instantly.
- Wrong names fixed by using the provider's own names + logos; old StatsBomb replay stays as an optional "demo replay" only.

### 3.2 Logos
Logo URLs cached to our storage on first sight (fast, offline-safe). Fallback crest only when none exists.

### 3.3 Views — user chooses primary + secondary
1. **By competition** (default primary): grouped, collapsible, pinned leagues first, live first.
2. **Timeline**: today's matches on a time ruler (kick-off order) — great for "what's on now/next".
3. **My matches**: only followed teams/leagues.
4. **Globe** (secondary by default): improved but no longer the landing page.
Settings: "Primary view" + "Secondary view" pickers (secondary is one tap away as a toggle); date strip (yesterday / today / tomorrow / calendar), search, league filter.
Match page: header with logos, live minute, events timeline, lineups pitch, stats bars, head-to-head (from provider), follow buttons.

**Acceptance C:** ≥ 80 real matches listed today with logos, names verified against provider, live updates within 30 s, view preferences persist.

---

## 4. Phase D — Replace Explore with things people actually use

The 75k-node graph goes. Same Wikidata data, three focused tools in **Discover**:
1. **Player & club profiles** (search-first): career path as a clean timeline (club logos, years, apps, goals), current squad by season, transfers in/out.
2. **"How are they connected?"** — pick two players (e.g. Salah ↔ Arda Güler) → shortest path through shared clubs/teammates, shown as a small animated chain (5–8 nodes, readable). Fun, shareable, uses the graph *properly*.
3. **Historic Moments** (2D replays) — kept, restyled, card grid with filters.
If any tool doesn't pass the "would a newcomer use this?" test in review, it's cut rather than shipped half-baked.

**Acceptance D:** path finder returns in < 300 ms for top-tier players; profiles render with logos; old graph code removed.

---

## 5. Phase E — Extras tray (drag & drop)

- Your core features are **always visible**. Extras live in a tray (button "＋ Extras"). User **drags** a module onto their Play home / Game page (dnd-kit), reorders, removes; layout saved per user.
- 6 extras (my picks, all $0):
  1. **Fair teams** — auto-split players into balanced sides (by position + self-rated level), reshuffle button, bib colours.
  2. **Heat & weather check** — temperature, wind, sunset for the game time (Open-Meteo); warns on Kuwait summer heat, suggests cooler slots.
  3. **Prayer-time aware scheduling** — shows prayer times for the area (Aladhan API) and flags clashes when picking a time (Kuwait/Turkey).
  4. **Cost splitter** — pitch price ÷ players, tick who paid (cash on the spot, no payments handled).
  5. **Best-day poll** — "which day works?" vote before fixing the date.
  6. **Who brings what** — ball, bibs, cones, water; claim an item.
- Optional 7th if time allows: **Carpool / meet point**.

**Acceptance E:** drag in/out/reorder works with mouse, touch and keyboard; layout persists; each module has tests.

---

## 6. Phase F — Globe as a secondary view, polished

Lighter style matching the new palette, real logos on markers, clustering by country, tap → same match sheet as the list. Kept fast; never blocks the page.

---

## 7. Phase G — QA, docs, demo

- Unit + integration tests for new rules; E2E for every main flow in en/tr/ar; visual review of each screen against the design checklist (no generic gradients/glow, consistent spacing, real empty states).
- Lighthouse (desktop) performance ≥ 90, accessibility ≥ 95 on Play, Matches, Discover.
- Update README, DEMO_SCRIPT (new 10-minute flow), DECISIONS, PROGRESS.
- Everything committed on `main`; I tell you when it's all done with a short summary.

---

## 8. Libraries I'll add
Motion (animation) · dnd-kit (drag & drop) · Vaul (sheets) · Sonner (toasts) · Phosphor icons · Fontsource Readex Pro + Big Shoulders Display · react-day-picker (dates) · qrcode (invite QR) · keep Radix, TanStack, MapLibre, Cesium.

## 9. What I won't do (unless you say)
No chat system, no in-app payments, no player ratings/rankings, no scraping of 365Scores.
