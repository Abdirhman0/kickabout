import { createHash } from "node:crypto";
import type { Point } from "@pw/db";

/**
 * Country lookup for provider country names (API-Football uses English names with hyphens, e.g. "Saudi-Arabia").
 * Centroids are approximate geographic centres (WGS84). UK home nations use user-assigned codes besides GB.
 */
const COUNTRIES: Record<string, { iso2: string; name: string; lat: number; lng: number }> = {
  england: { iso2: "GB", name: "England", lat: 52.5, lng: -1.5 },
  scotland: { iso2: "XS", name: "Scotland", lat: 56.8, lng: -4.2 },
  wales: { iso2: "XW", name: "Wales", lat: 52.3, lng: -3.7 },
  "northern ireland": { iso2: "XI", name: "Northern Ireland", lat: 54.6, lng: -6.7 },
  spain: { iso2: "ES", name: "Spain", lat: 40.2, lng: -3.6 },
  france: { iso2: "FR", name: "France", lat: 46.6, lng: 2.4 },
  germany: { iso2: "DE", name: "Germany", lat: 51.1, lng: 10.4 },
  italy: { iso2: "IT", name: "Italy", lat: 42.8, lng: 12.5 },
  turkey: { iso2: "TR", name: "Türkiye", lat: 39.0, lng: 35.2 },
  türkiye: { iso2: "TR", name: "Türkiye", lat: 39.0, lng: 35.2 },
  "saudi arabia": { iso2: "SA", name: "Saudi Arabia", lat: 23.9, lng: 45.1 },
  kuwait: { iso2: "KW", name: "Kuwait", lat: 29.3, lng: 47.6 },
  usa: { iso2: "US", name: "United States", lat: 39.8, lng: -98.6 },
  "united states": { iso2: "US", name: "United States", lat: 39.8, lng: -98.6 },
  brazil: { iso2: "BR", name: "Brazil", lat: -10.8, lng: -52.9 },
  argentina: { iso2: "AR", name: "Argentina", lat: -35.4, lng: -65.2 },
  portugal: { iso2: "PT", name: "Portugal", lat: 39.6, lng: -8.0 },
  netherlands: { iso2: "NL", name: "Netherlands", lat: 52.2, lng: 5.5 },
  belgium: { iso2: "BE", name: "Belgium", lat: 50.6, lng: 4.6 },
  mexico: { iso2: "MX", name: "Mexico", lat: 23.6, lng: -102.5 },
  japan: { iso2: "JP", name: "Japan", lat: 36.2, lng: 138.3 },
  australia: { iso2: "AU", name: "Australia", lat: -25.3, lng: 133.8 },
  greece: { iso2: "GR", name: "Greece", lat: 39.1, lng: 21.8 },
  austria: { iso2: "AT", name: "Austria", lat: 47.6, lng: 14.1 },
  switzerland: { iso2: "CH", name: "Switzerland", lat: 46.8, lng: 8.2 },
  denmark: { iso2: "DK", name: "Denmark", lat: 56.0, lng: 10.0 },
  sweden: { iso2: "SE", name: "Sweden", lat: 62.0, lng: 15.0 },
  norway: { iso2: "NO", name: "Norway", lat: 64.5, lng: 11.5 },
  poland: { iso2: "PL", name: "Poland", lat: 52.1, lng: 19.4 },
  ukraine: { iso2: "UA", name: "Ukraine", lat: 49.0, lng: 31.4 },
  russia: { iso2: "RU", name: "Russia", lat: 55.7, lng: 37.6 },
  egypt: { iso2: "EG", name: "Egypt", lat: 26.8, lng: 30.8 },
  morocco: { iso2: "MA", name: "Morocco", lat: 31.8, lng: -7.1 },
  qatar: { iso2: "QA", name: "Qatar", lat: 25.3, lng: 51.2 },
  "united arab emirates": { iso2: "AE", name: "United Arab Emirates", lat: 23.4, lng: 53.8 },
  china: { iso2: "CN", name: "China", lat: 35.9, lng: 104.2 },
  "korea republic": { iso2: "KR", name: "Korea Republic", lat: 36.5, lng: 127.9 },
  "south korea": { iso2: "KR", name: "Korea Republic", lat: 36.5, lng: 127.9 },
  chile: { iso2: "CL", name: "Chile", lat: -35.7, lng: -71.5 },
  colombia: { iso2: "CO", name: "Colombia", lat: 4.6, lng: -74.3 },
  uruguay: { iso2: "UY", name: "Uruguay", lat: -32.5, lng: -55.8 },
  croatia: { iso2: "HR", name: "Croatia", lat: 45.1, lng: 15.2 },
  "czech republic": { iso2: "CZ", name: "Czech Republic", lat: 49.8, lng: 15.5 },
  // v2 Phase C (ESPN / TheSportsDB countries)
  czechia: { iso2: "CZ", name: "Czech Republic", lat: 49.8, lng: 15.5 },
  "south africa": { iso2: "ZA", name: "South Africa", lat: -29.0, lng: 25.1 },
  india: { iso2: "IN", name: "India", lat: 22.9, lng: 79.6 },
  ecuador: { iso2: "EC", name: "Ecuador", lat: -1.4, lng: -78.4 },
  paraguay: { iso2: "PY", name: "Paraguay", lat: -23.4, lng: -58.4 },
  peru: { iso2: "PE", name: "Peru", lat: -9.2, lng: -75.0 },
  bolivia: { iso2: "BO", name: "Bolivia", lat: -16.7, lng: -64.7 },
  venezuela: { iso2: "VE", name: "Venezuela", lat: 7.1, lng: -66.2 },
  "costa rica": { iso2: "CR", name: "Costa Rica", lat: 9.9, lng: -84.2 },
  canada: { iso2: "CA", name: "Canada", lat: 56.1, lng: -106.3 },
  iran: { iso2: "IR", name: "Iran", lat: 32.4, lng: 53.7 },
  iraq: { iso2: "IQ", name: "Iraq", lat: 33.2, lng: 43.7 },
  bahrain: { iso2: "BH", name: "Bahrain", lat: 26.0, lng: 50.55 },
  oman: { iso2: "OM", name: "Oman", lat: 21.5, lng: 55.9 },
  jordan: { iso2: "JO", name: "Jordan", lat: 30.6, lng: 36.2 },
  tunisia: { iso2: "TN", name: "Tunisia", lat: 33.9, lng: 9.5 },
  algeria: { iso2: "DZ", name: "Algeria", lat: 28.0, lng: 1.7 },
  nigeria: { iso2: "NG", name: "Nigeria", lat: 9.1, lng: 8.7 },
  ghana: { iso2: "GH", name: "Ghana", lat: 7.9, lng: -1.0 },
  tanzania: { iso2: "TZ", name: "Tanzania", lat: -6.4, lng: 34.9 },
  angola: { iso2: "AO", name: "Angola", lat: -11.2, lng: 17.9 },
  sudan: { iso2: "SD", name: "Sudan", lat: 12.9, lng: 30.2 },
  ireland: { iso2: "IE", name: "Ireland", lat: 53.4, lng: -8.2 },
  "republic of ireland": { iso2: "IE", name: "Ireland", lat: 53.4, lng: -8.2 },
  finland: { iso2: "FI", name: "Finland", lat: 61.9, lng: 25.7 },
  hungary: { iso2: "HU", name: "Hungary", lat: 47.2, lng: 19.5 },
  romania: { iso2: "RO", name: "Romania", lat: 45.9, lng: 24.97 },
  serbia: { iso2: "RS", name: "Serbia", lat: 44.0, lng: 21.0 },
  bulgaria: { iso2: "BG", name: "Bulgaria", lat: 42.7, lng: 25.5 },
  cyprus: { iso2: "CY", name: "Cyprus", lat: 35.1, lng: 33.4 },
  israel: { iso2: "IL", name: "Israel", lat: 31.0, lng: 34.9 },
  slovakia: { iso2: "SK", name: "Slovakia", lat: 48.7, lng: 19.7 },
  slovenia: { iso2: "SI", name: "Slovenia", lat: 46.2, lng: 14.99 },
  iceland: { iso2: "IS", name: "Iceland", lat: 64.96, lng: -19.0 },
  thailand: { iso2: "TH", name: "Thailand", lat: 15.9, lng: 100.99 },
};

export function lookupCountry(name: string | null | undefined) {
  if (!name) return null;
  return COUNTRIES[name.trim().toLowerCase().replace(/-/g, " ")] ?? null;
}

/** Deterministic jitter in [−0.6°, +0.6°] from hash(fixtureId) (§8.3). */
export function jitter(fixtureId: string): { dLat: number; dLng: number } {
  const h = createHash("sha1").update(fixtureId).digest();
  const u = (o: number) => h.readUInt32BE(o) / 0xffffffff;
  return { dLat: (u(0) * 2 - 1) * 0.6, dLng: (u(4) * 2 - 1) * 0.6 };
}

export type GeoResult = { geom: Point; precision: "venue" | "city" | "country" } | null;

/** §8.3: venue coords → venue; home-team venue / city coords → city; else country centroid + jitter → country. */
export function resolveGeo(fixtureId: string, venue: Point | null, city: Point | null, countryCentroid: Point | null): GeoResult {
  if (venue) return { geom: venue, precision: "venue" };
  if (city) return { geom: city, precision: "city" };
  if (countryCentroid) {
    const j = jitter(fixtureId);
    return { geom: { lat: countryCentroid.lat + j.dLat, lng: countryCentroid.lng + j.dLng }, precision: "country" };
  }
  return null;
}
