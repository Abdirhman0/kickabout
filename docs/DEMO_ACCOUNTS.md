# Demo accounts

All accounts are fictional and flagged `is_demo = true`. **Every password is the value of `DEMO_PASSWORD`** in `.env`
(argon2id, same parameters as normal registration). Re-create the whole demo world at any time with:

```
pnpm db:seed        # idempotent: replaces only is_demo rows; all times are relative to "now"
```

Re-seed shortly before a demo: open reservation requests expire after at most 2 hours (PLAN §8.5).

## Staff

| Email | Role | Locale | Use for |
|---|---|---|---|
| `admin@demo.local` | admin | en | Dev Panel, any Owner Console page |
| `owner.kuwait@demo.local` | owner | ar | Owner of **Night Turf Arena 3** (Salmiya) and **Gulf Breeze Five** (Hawalli) — DEMO_SCRIPT window C, step 10 (confirm + analytics) |
| `owner.ankara@demo.local` | owner | tr | Owner of Sincan Gece Sahası, Çankaya Halı Saha 7 |
| `owner.london@demo.local` | owner | en | Owner of Northside Five, Brixton Cage Pitches |

Unclaimed listings (phone/WhatsApp only, can be claimed from Owner Console home): Jabriya Sand Court, Kuzey Yıldız Arena, Marsh Lane Turf.

## Team leaders (Play)

| Email | Team (code, invite) | City / area | Locale |
|---|---|---|---|
| `leader.salmiya@demo.local` | Salmiya Lights FC (SLF, `M4QRHKEB`) | Kuwait City / Salmiya | ar |
| `leader.hawalli@demo.local` | Hawalli Harbour (HWH, `4AQR8AHB`) | Kuwait City / Hawalli | ar |
| `leader.jabriya@demo.local` | Jabriya Nights (JBN, `RMPX7KCF`) | Kuwait City / Jabriya | ar |
| `leader.gulfroad@demo.local` | Gulf Road Rovers (GRR, `73V7J88B`) | Kuwait City / Salmiya | ar |
| `leader.sincan@demo.local` | Sincan Yıldızları (SNY, `XKV8QTPW`) | Ankara / Sincan | tr |
| `leader.cankaya@demo.local` | Çankaya Kartalları (CNK, `3HCWTPNM`) | Ankara / Çankaya | tr |
| `leader.kizilay@demo.local` | Kızılay Gece (KZG, `3V24CZHR`) | Ankara / Çankaya | tr |
| `leader.ova@demo.local` | Ova Rüzgarı (OVR, `BFQ733DN`) | Ankara / Sincan | tr |
| `leader.hackney@demo.local` | Hackney Marsh Wanderers (HMW, `8X4M8D82`) | London / Hackney | en |
| `leader.brixton@demo.local` | Brixton Floodlights (BXF, `PR5CF697`) | London / Brixton | en |
| `leader.dalston@demo.local` | Dalston Five (DLF, `Y5DEBH52`) | London / Hackney | en |
| `leader.electric@demo.local` | Electric Avenue FC (EAF, `SP5JHAKY`) | London / Brixton | en |

Members: `kw.player02…12@demo.local`, `tr.player02…12@demo.local`, `uk.player02…12@demo.local` (two per team).
Guests (no team, "available as guest" ON): `guest.salmiya@demo.local`, `guest.hawalli@demo.local`, `guest.ankara@demo.local`, `guest.london@demo.local`.

Invite codes are deterministic (derived from the team code), so they survive re-seeding.

## Seeded state (relative to the seed time, pitch-local)

- Salmiya Lights FC vs Hawalli Harbour — tomorrow 21:00, Night Turf Arena 3 Cage A — **confirmed**.
- Jabriya Nights vs Gulf Road Rovers — +2 days 20:00, Gulf Breeze Five — **awaiting pitch** (request in the owner inbox).
- Hawalli Harbour vs Gulf Road Rovers — +3 days 22:00, Cage B — confirmed, **needs 2 players** (one guest application pending).
- Ankara: one confirmed, one awaiting pitch; London: one confirmed match needing a goalkeeper.
- Pending challenge to Salmiya Lights FC from Gulf Road Rovers (+4 days), plus one in Ankara and one in London.
- 20 reservations in every state, 4 blocks, 3 deals, 4 weekly bookings, 200 synthetic searches (missed demand).

## v2 casual groups & pickup games (Phase B — `data/seed/groups-games.json`, API in `docs/API_GROUPS_GAMES.md`)

Same accounts, same `pnpm db:seed`. Group invite codes are deterministic too.

| Group (code, invite) | City / area | Organizer | Notes |
|---|---|---|---|
| Salmiya Beach Kickabout (SBK, `VPTEQJ8N`) | Kuwait / Salmiya (beach pin) | `leader.salmiya` (co: `guest.salmiya`) | public casual; **2 pending join requests** (`guest.hawalli`, `kw.player06`) |
| Hawalli Sunset Five (HSF, `9EY2SZFT`) | Kuwait / Hawalli | `leader.hawalli` | public casual |
| Jabriya Night Runners (JNR, `CSB7CQVD`) | Kuwait / Jabriya | `leader.jabriya` | **invite-only** (hidden from nearby lists) |
| Corniche Ballers (CBK, `KVBGWKM3`) | Kuwait / Salmiya | `leader.gulfroad` | public casual |
| Gençlik Parkı Keyif Maçı (GKC, `FRG9EFET`) | Ankara / Çankaya (park pin) | `leader.cankaya` | public; 1 pending request (`leader.kizilay`) |
| Sincan İş Çıkışı (SIF, `EPVSHFTW`) | Ankara / Sincan | `leader.sincan` | public; 1 pending request (`leader.ova`) |
| Hackney Marshes Regulars (HMS, `5CAWGD53`) | London / Hackney (Marshes pin) | `leader.hackney` (co: `leader.dalston`) | public; **2 pending requests** (`uk.player05`, `uk.player11`) |
| Brixton Lunch League (BLL, `VD23TC8C`) | London / Brixton | `leader.brixton` | **club** (one-club rule applies) |

Upcoming games (day = from today, local time):

| Game | When | Where | Type | State |
|---|---|---|---|---|
| Beach kickabout by the flag (SBK) | +1 d 17:00 | custom pin **Salmiya Beach by the flag** | internal, weekly | 5/14 in, **request from `guest.hawalli`** |
| Sea Park 5-a-side (HSF) | +2 d 18:30 | custom pin **Al-Shaab Sea Park** | open, 0.500 KWD | **full 10/10 + 2 on the waitlist** |
| Gulf Road sunset game | +3 d 19:00 | custom pin **Gulf Road Corniche** | open (no group) | 4/12 — join instantly |
| Beach crew vs Corniche Ballers | +4 d 21:00 | Night Turf Arena 3 · Cage A | vs_group (A/B sides) | 5/10 |
| Hawalli after-work five (HSF) | +5 d 20:00 | Gulf Breeze Five · Pitch 1 | internal | 4/10, request from `guest.salmiya` |
| Late one at the sand court (JNR) | +2 d 22:00 | Jabriya Sand Court | internal, invite-only | 4/14 |
| Gençlik Parkı sabah maçı (GKC) | +3 d 10:00 | custom pin **Ankara Gençlik Parkı** | internal, weekly | 5/14, request from `tr.player09` |
| Sincan akşam halı saha (SIF) | +1 d 20:00 | Sincan Gece Sahası | open, 150 TRY | 6/14 |
| Gençlik Parkı vs Sincan | +6 d 19:00 | Çankaya Halı Saha 7 | vs_group | 4/14 |
| Marshes morning 11s (HMS) | +2 d 10:00 | custom pin **Hackney Marshes** | internal, weekly | 7/22, request from `uk.player05` |
| Victoria Park pickup | +1 d 18:00 | custom pin **Victoria Park** | open (no group), £3 | **full 10/10 + 2 waitlist** |
| Lunch League five (BLL) | +3 d 12:30 | Brixton Cage Pitches | internal | 6/10 |
| Northside evening five (HMS) | +4 d 19:00 | Northside Five | open | 2/10 |

Weekly games get their next occurrence created by the api job within a minute of starting the api. Play profiles
(preferred positions + self-rated level) are seeded for 22 players; "People near you" shows the four `guest.*` accounts
(available to play). Demo flow: `guest.hawalli` → Play → games near Hawalli → *Beach kickabout* shows "requested";
`leader.salmiya` (second window) → game page → approve → both windows update; split teams; `guest.hawalli` leaves
*Sea Park 5-a-side* → the first waitlisted player is promoted.

## Personas for the v2 DEMO_SCRIPT

- **Window A**: `leader.salmiya@demo.local` is the organizer. Creates the Salmiya Beach game, approves, splits teams,
  uses Extras and turns the game into a group (steps 2–9, 11).
- **Window B**: `guest.hawalli@demo.local` is the player who asks to join and claims an item (steps 4, 6).
- **Window C**: `owner.kuwait@demo.local` is the Owner Console persona. Confirms the seeded Gulf Breeze Five request and shows analytics (step 10).
- **Window D**: logged out, for the first-run welcome (step 1).

Re-seed with `docker compose --profile apps run --rm seed` (from `infra/`) or `pnpm db:seed`.

## v1 personas (team challenge flow, still supported)

1. **Browser window A** — `leader.salmiya@demo.local` → Play → Nearby teams (Kuwait City) → availability toggle on the
   confirmed match → **Challenge** Hawalli Harbour → pick Night Turf Arena 3 → a free slot → send.
2. **Browser window B** — `leader.hawalli@demo.local` → Play → "Challenges received" → **Accept**.
   Both windows now show the match as *Awaiting pitch*.
3. **Browser window B (re-login) or C** — `owner.kuwait@demo.local` → Owner Console → Night Turf Arena 3 → Requests →
   **Confirm**. Both leaders' match cards switch to *Confirmed* (WS push, or ≤ 20 s polling fallback).
4. Owner Console → Analytics: occupancy heatmap, KWD revenue (3 decimals), no-show rate, missed demand, top teams.
5. Switch the UI to العربية to show the fully mirrored layout with Saturday week start and Fri–Sat weekend.

## Roles (hierarchy)

**Admin** can do everything (passes every role check, manages every group/game/pitch) > **Owner** (own pitches) / **Coach** (organizer powers in the groups they belong to; can't delete a group or transfer ownership) > **Captain / Vice-captain** (group organizer / co-organizer) > **Player**.

| Email | Role | Groups |
|---|---|---|
| `coach.kuwait@demo.local` | coach | all Kuwait demo groups |
| `coach.ankara@demo.local` | coach | all Ankara demo groups |
| `coach.london@demo.local` | coach | all London demo groups |

**Your own admin account** is not a demo account: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters) in the environment (`.env` locally, or the API service's variables on the host) and run `pnpm db:seed`. It survives demo re-seeds. `ADMIN_RESET_PASSWORD=true` resets the password on the next seed.
