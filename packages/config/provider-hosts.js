// Hostnames of data providers (rate-limited APIs + the key-less v2 sources ESPN / TheSportsDB). Only packages/providers/src/http/** may reference them.
// Used as an esquery regex inside eslint.config.js (no-restricted-syntax).
export const PROVIDER_HOST_PATTERN = String.raw`(api-sports\.io|api-football\.com|football-data\.org|open-meteo\.com|aladhan\.com|espn\.com|espncdn\.com|thesportsdb\.com)`;
