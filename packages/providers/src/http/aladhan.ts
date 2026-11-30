// Aladhan prayer-times API (free, no key). https://aladhan.com/prayer-times-api — `timings/{DD-MM-YYYY}` endpoint.
import { PRAYERS, err, type PrayerTime, type PrayerTimesDTO } from "@pw/contracts";
import { cached, getJson, roundCoord, zonedToUtc, type KeylessClientOpts } from "./cached.ts";

export const ALADHAN_BASE = process.env.ALADHAN_BASE || "https://api.aladhan.com/v1";
export const ALADHAN_CACHE_TTL_SEC = 36 * 3600;

/** Calculation method ids, verified against GET /v1/methods on 2026-11-29 (9 = Kuwait, 13 = Diyanet/Turkey, 3 = MWL). */
export const ALADHAN_METHODS = { KW: 9, TR: 13, DEFAULT: 3 } as const;

/** Rough country boxes — good enough to pick a calculation method when the caller gives no country. */
const BOXES: { cc: "KW" | "TR"; minLat: number; maxLat: number; minLng: number; maxLng: number }[] = [
  { cc: "KW", minLat: 28.5, maxLat: 30.15, minLng: 46.5, maxLng: 48.6 },
  { cc: "TR", minLat: 35.8, maxLat: 42.2, minLng: 25.6, maxLng: 44.9 },
];

export function countryFor(lat: number, lng: number): string | null {
  return BOXES.find((b) => lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng)?.cc ?? null;
}

export function aladhanMethodFor(lat: number, lng: number, country?: string | null): number {
  const cc = (country ?? countryFor(lat, lng) ?? "").toUpperCase();
  return cc === "KW" ? ALADHAN_METHODS.KW : cc === "TR" ? ALADHAN_METHODS.TR : ALADHAN_METHODS.DEFAULT;
}

type Raw = {
  code?: number;
  data?: {
    timings?: Record<string, string>;
    meta?: { timezone?: string; method?: { id?: number; name?: string } };
  };
};

const hhmm = (s: string | undefined) => /(\d{2}):(\d{2})/.exec(s ?? "")?.[0] ?? null;

/** Parses a `timings` response for local date `date` (YYYY-MM-DD) into UTC instants. */
export function parseAladhan(body: unknown, date: string): PrayerTimesDTO {
  const r = body as Raw;
  const t = r.data?.timings;
  const tz = r.data?.meta?.timezone;
  if (r.code !== 200 || !t || !tz) throw err("UNAVAILABLE", "Prayer times unavailable");
  const times: PrayerTime[] = [];
  for (const name of PRAYERS) {
    const local = hhmm(t[name]);
    if (local) times.push({ name, local, at: zonedToUtc(date, local, tz).toISOString() });
  }
  const sr = hhmm(t.Sunrise);
  return {
    date,
    timezone: tz,
    method: { id: r.data?.meta?.method?.id ?? -1, name: r.data?.meta?.method?.name ?? "" },
    times,
    sunrise: sr ? zonedToUtc(date, sr, tz).toISOString() : null,
    source: "aladhan",
  };
}

export function aladhanUrl(lat: string, lng: string, date: string, method: number, base = ALADHAN_BASE): string {
  const [y, m, d] = date.split("-");
  const u = new URL(`${base.replace(/\/$/, "")}/timings/${d}-${m}-${y}`);
  u.searchParams.set("latitude", lat);
  u.searchParams.set("longitude", lng);
  u.searchParams.set("method", String(method));
  return u.toString();
}

export function createAladhanClient(opts: KeylessClientOpts) {
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as NonNullable<KeylessClientOpts["fetchImpl"]>);
  return {
    /** Prayer times for a local date; cached per day per rounded location + method. */
    async timings(lat: number, lng: number, date: string, method: number): Promise<PrayerTimesDTO> {
      const la = roundCoord(lat);
      const lo = roundCoord(lng);
      return cached(opts.redis, `extras:pt:${la}:${lo}:${date}:${method}`, ALADHAN_CACHE_TTL_SEC, async () =>
        parseAladhan(await getJson(fetchImpl, aladhanUrl(la, lo, date, method, opts.base), opts.timeoutMs), date),
      );
    },
  };
}
export type AladhanClient = ReturnType<typeof createAladhanClient>;
