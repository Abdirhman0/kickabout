// Country resolution helpers for the ETL.

/** QIDs of historical / constituent countries mapped onto a present-day ISO 3166-1 alpha-2 code. */
export const COUNTRY_QID_ALIASES: Record<string, string> = {
  Q21: "GB", // England
  Q22: "GB", // Scotland
  Q25: "GB", // Wales
  Q26: "GB", // Northern Ireland
  Q174193: "GB", // United Kingdom of Great Britain and Ireland
  Q713750: "DE", // West Germany
  Q16957: "DE", // East Germany
  Q43287: "DE", // German Empire
  Q15180: "RU", // Soviet Union
  Q36704: "RS", // Yugoslavia
  Q838261: "RS", // Serbia and Montenegro
  Q33946: "CZ", // Czechoslovakia
  Q1246: "XK", // Kosovo (no P297; XK is the common user-assigned code)
  Q34754: "CW", // Netherlands Antilles → Curaçao
  Q29999: "NL", // Kingdom of the Netherlands
};

/** ISO2 codes forced for FIFA countries whose Wikidata item has no P297. */
export const ISO_OVERRIDES: Record<string, string> = { Q1246: "XK", Q55: "NL" };

/**
 * FIFA members the P463 query misses (verified 2026-11-28: the Hellenic FF item has no P463 FIFA; the
 * Netherlands item Q55 has no P297). Added as if returned by countries.rq.
 */
export const SUPPLEMENTARY_COUNTRIES: Array<{ country: string; iso2: string; label: string; coord: string }> = [
  { country: "Q41", iso2: "GR", label: "Greece", coord: "Point(22.0 39.0)" },
];

/**
 * Fetch order for per-country queries: strongest football nations first so a partial run already covers
 * the showcase; every remaining FIFA country follows alphabetically.
 */
export const PRIORITY: string[] = [
  "TR", "GB", "ES", "DE", "IT", "FR", "PT", "NL", "BE", "BR", "AR", "US", "MX", "SA", "KW", "AE", "QA", "EG",
  "MA", "JP", "KR", "AU", "CH", "AT", "DK", "SE", "NO", "PL", "CZ", "HR", "RS", "GR", "UA", "RU", "RO",
  "HU", "SK", "SI", "BG", "IE", "FI", "CO", "UY", "CL", "PE", "EC", "PY", "BO", "VE", "CN", "IR", "IQ",
  "NG", "GH", "SN", "CI", "CM", "DZ", "TN", "ZA", "CA", "IL", "CY", "BA", "AL", "MK", "ME", "GE", "AZ", "KZ",
  "BY", "LT", "LV", "EE", "IS", "LU", "MT", "IN", "TH", "VN", "ID", "MY", "JO", "BH", "OM", "LB", "SY",
].filter((c, i, a) => a.indexOf(c) === i);

/** Parses a WKT "Point(lon lat)" literal. */
export function parsePoint(wkt: string | undefined): { lon: number; lat: number } | null {
  if (!wkt) return null;
  const m = /Point\(\s*(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s*\)/.exec(wkt);
  if (!m) return null;
  const lon = Number(m[1]);
  const lat = Number(m[2]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lon, lat };
}

/** Year of an xsd:dateTime literal ("1905-10-01T00:00:00Z", "-0050-..." is rejected). */
export function parseYear(v: string | undefined): number | null {
  if (!v) return null;
  const m = /^(\d{4})-/.exec(v);
  if (!m) return null;
  const y = Number(m[1]);
  return y >= 1800 && y <= 2100 ? y : null;
}
