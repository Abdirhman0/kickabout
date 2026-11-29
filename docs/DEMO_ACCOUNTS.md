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
| `owner.kuwait@demo.local` | owner | ar | Owner of **Night Turf Arena 3** (Salmiya) and **Gulf Breeze Five** (Hawalli) — DEMO_SCRIPT step 7 (confirm) and 8 (analytics) |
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

## Personas for DEMO_SCRIPT step 7–8 (Play + Owner Console)

1. **Browser window A** — `leader.salmiya@demo.local` → Play → Nearby teams (Kuwait City) → availability toggle on the
   confirmed match → **Challenge** Hawalli Harbour → pick Night Turf Arena 3 → a free slot → send.
2. **Browser window B** — `leader.hawalli@demo.local` → Play → "Challenges received" → **Accept**.
   Both windows now show the match as *Awaiting pitch*.
3. **Browser window B (re-login) or C** — `owner.kuwait@demo.local` → Owner Console → Night Turf Arena 3 → Requests →
   **Confirm**. Both leaders' match cards switch to *Confirmed* (WS push, or ≤ 20 s polling fallback).
4. Owner Console → Analytics: occupancy heatmap, KWD revenue (3 decimals), no-show rate, missed demand, top teams.
5. Switch the UI to العربية to show the fully mirrored layout with Saturday week start and Fri–Sat weekend.
