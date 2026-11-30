# Kickabout — design prompt (copy-paste ready)

Use this as the brief for any designer, design tool (Figma AI, v0, Lovable, Galileo, Stitch) or coding agent.
It describes how the whole app must look and behave. It is the source of truth for the v2 redesign.

---

## The prompt

> Design **Kickabout**, a football app for real people in a real city (first markets: Kuwait City, Ankara, London).
> Two jobs: **(1) organise casual games with your people** — a one-off kickabout on Salmiya Beach, a weekly 7-a-side,
> a group that grows into a team — and **(2) follow pro football** with live scores, logos and line-ups.
> Audience: 18–40, phone-first but used on laptops too, mixed Arabic / Turkish / English speakers.
> It must feel like **a printed matchday programme meets a modern sports app** — warm, confident, human —
> and must NOT look like a generic AI template (no dark-mode-neon, no purple gradients, no glassmorphism,
> no glowing cards, no emoji icons, no stock 3D illustrations, no centred marketing hero inside the app).

### 1. Personality
- Warm, local, a bit cheeky. Copy talks like a friend organising a game: "8 in, 2 spots left", "Bring a dark shirt".
- One obvious action per screen, always in kit-orange. Everything else is quieter.
- Data is precise (scores, times, distances) but never cold.

### 2. Colour — "Matchday Paper" (light is the default, dark is a first-class twin)
| Role | Light | Dark | Used for |
|---|---|---|---|
| Paper (page) | `#F5F2EA` | `#121413` | App background — warm off-white, never pure white |
| Card | `#FFFFFF` | `#1B1E1C` | Cards, sheets |
| Card-2 / Card-3 | `#EFEBE1` / `#E6E1D4` | `#242826` / `#2E3330` | Inputs, segmented controls, hover rows |
| Ink | `#16181A` | `#ECEAE3` | Text |
| Muted ink | `#5D6166` | `#A3A69F` | Secondary text |
| Hairline | `#E3DED2` | `#2E3330` | Dividers, card borders |
| **Pitch green (brand)** | `#0F5B3A` | `#4FB585` | Logo, active tab, selected states, map pitches |
| **Kit orange (action)** | `#C94A22` | `#F07048` | Primary buttons: Join, Create game, Save |
| **Live red** | `#CF2238` | `#FF5A67` | Only the live dot + live minute. Never decoration |
| Info blue | `#2B59C3` | `#8FB0FF` | Links, focus ring |
| Success / Warning / Danger | `#1B7A43` / `#8A5C00` / `#B42318` | `#4CC27D` / `#E5A93A` / `#FF7A70` | States |
Each strong colour has a `soft` tint (e.g. brand-soft `#E2EEE7`) for chip and badge backgrounds.
Rules: one accent per component; orange covers ≤ 10% of any screen; every text pair passes WCAG AA in both themes.

### 3. Type
- **Readex Pro** for everything (one family covers Latin, Turkish and Arabic, so all three languages look like the same product). Weights 400 / 500 / 600.
- **Big Shoulders Display** (600–800) for scores, clocks, "8 / 10", big numbers. Tabular numerals. Scores always left-to-right, even in Arabic.
- Scale (px): 12 · 14 · 16 (body) · 18 · 22 · 28 · 36 · 56 (score hero). Line height 1.5 for body, 1.1 for display.

### 4. Shape, depth, texture
- Radii: 10 px controls, 14 px cards, 20 px sheets; fully round only for avatars, chips, the live dot.
- Depth by surface steps + 1 px hairlines, plus ONE soft shadow level for floating things (sheets, popovers): `0 8px 24px rgba(22,24,26,.08)`.
- Optional texture: a very faint chalk-line pitch motif (centre circle / halfway line) in empty headers — never behind text.
- Icons: Phosphor, regular weight, duotone only for empty states; 20 px in lists, 24 px in nav.

### 5. Motion (Motion library; all respect "reduce motion")
- Cards → detail: shared-element morph (card grows into the game page), 280 ms, ease-out `cubic-bezier(.2,.8,.2,1)`.
- Lists: 40 ms stagger fade-up, no bounce on data lists.
- Join button: press-scale 0.97 → success check morph; the "8 / 10" meter fills with a spring.
- Score change: old digit slides up, new one slides in (200 ms) + a 1.2 s live-red underline flash.
- Sheets: spring from bottom on mobile, from the side on desktop; exit faster than enter.
- No decorative animation without a data or user trigger.

### 6. Layout & navigation
- 4 tabs: **Play** (home) · **Matches** · **Discover** · **You**. Bottom bar on phones (labels always visible), top bar on desktop with search (Ctrl/⌘ K).
- 4 px grid; spacing 4/8/12/16/24/32/48; page max width 1200 px; 16 px side gutters on phones.
- Touch targets ≥ 44 px. Everything works with keyboard, and mirrors correctly in Arabic (RTL).

### 7. Screens, step by step
1. **Welcome (first run, 3 steps)** — language → pick your area on a map ("Use my location") → "What do you want?" Play / Follow matches / Both. Big friendly type, one button per step, progress dots.
2. **Play (home)** — top: map of your area with pins (games orange, groups green, pitches outlined); collapsible to a peek sheet on phones. Below: "Your next game" (big card: day, time, place, 8/10 meter), "Games near you" (cards with distance + spots left), "Groups near you". Floating **Create game** button.
3. **Create game (stepper, 30 s)** — When → Where (pick a listed pitch with prices *or* drop a pin: "Salmiya Beach, by the flag") → Who (Play among ourselves / vs another group / Open to anyone + max players) → Details (cost per player, level, note) → done screen with share link + QR.
4. **Game page** — hero card (date, time, place, directions), live "8 / 10 in" meter, players as avatars split into Side A / Side B (shuffle button for the organiser), one primary button that changes: Join / Ask to join / Leave / You're on the waitlist #2. Organiser drawer: requests, add/remove players, edit, "Make this a group". Extras zone below.
5. **Group page** — crest + name + area, members with roles, next games, join requests, invite link/QR, settings.
6. **People near you** — avatars, area, distance, positions; "Invite to game". Your own "Available to play" toggle on top.
7. **Matches** — date strip (Yesterday · Today · Tomorrow · calendar), search, view switch with the user's **primary** and **secondary** view (By competition · Timeline · My matches · Globe). Match rows: logos, names, Big-Shoulders score, live minute with pulsing red dot.
8. **Match page** — logos and score hero, then tabs: Overview (events timeline), Line-ups (pitch graphic), Stats (paired bars), Pulse, Head-to-head.
9. **Discover** — search-first: players & clubs (career timeline with club crests), **How are they connected?** (two pickers → an animated chain Player → Club (years) → Player), Historic Moments (2D replays).
10. **You** — profile, groups, followed teams, language, theme (Auto / Light / Dark), notifications, data export/delete.
11. **Extras tray** — "+ Extras" opens a tray of module cards (Fair teams, Heat & weather, Prayer times, Cost splitter, Best-day poll, Who brings what); drag onto Play home or a game page, reorder, remove. Core features never move.

### 8. States
- Skeletons shaped like the real content (not grey bars everywhere).
- Empty states = one short sentence + one button ("No games near you yet. Start one.").
- Errors say what happened and what to do; offline shows "Last updated 21:04" instead of an error page.

### 9. Accessibility & languages
- AA contrast in both themes, visible focus ring (info blue, 2 px, offset 2), labels on every icon button.
- Full Arabic RTL mirroring (except scores, clocks and maps); Turkish characters render in the same font; Kuwait week starts Saturday, weekend Fri–Sat.

### 10. Don'ts (reject in review)
Neon on black · purple/blue gradients · glass blur panels · glowing borders · more than one accent per component · emoji as icons · centred landing-page heroes inside the app · tiny 12 px body text · placeholder-only form labels · motion without meaning.
