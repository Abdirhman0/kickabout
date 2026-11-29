# Provider probe (Phase 3)

Run: 2026-11-29T00:21:11.390Z · calls made: **0** (manual pool, max 4)

| Item | Result |
|---|---|
| APIFOOTBALL_KEY | missing — probe made 0 calls (API-Football answers 403 without a key) |
| FOOTBALLDATA_KEY | missing |
| Rate-limit header names (VERIFY) | UNRESOLVED → fallback: read `x-ratelimit-requests-remaining` (daily) per API-Football docs; ledger stays authoritative when absent |
| Free-plan season access (VERIFY) | UNRESOLVED → fallback: historical replay uses the offline StatsBomb bundle (data/seed/historical/2016-02-06), zero provider calls |
| `ids` max (VERIFY) | UNRESOLVED → fallback: 20 per call (documented maximum) |
| Live data current? (VERIFY) | UNRESOLVED → fallback: PRIMARY_PROVIDER=apifootball; football-data adapter available behind the same interface |

Recommendation: `PRIMARY_PROVIDER=apifootball`, `TRACKED_LEAGUE_IDS=39,140,135,78,61,203,307,330,2,3,13,253`
