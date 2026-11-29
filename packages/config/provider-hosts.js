// Hostnames of rate-limited data providers. Only packages/providers/src/http/** may reference them.
// Used as an esquery regex inside eslint.config.js (no-restricted-syntax).
export const PROVIDER_HOST_PATTERN = String.raw`(api-sports\.io|api-football\.com|football-data\.org|open-meteo\.com|aladhan\.com)`;
