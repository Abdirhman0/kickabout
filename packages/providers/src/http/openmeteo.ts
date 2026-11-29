// Open-Meteo forecast API (free, no key). https://open-meteo.com/en/docs
import { err } from "@pw/contracts";
import { cached, getJson, roundCoord, type KeylessClientOpts } from "./cached.ts";

export const OPENMETEO_BASE = process.env.OPENMETEO_BASE || "https://api.open-meteo.com/v1";
export const OPENMETEO_CACHE_TTL_SEC = 30 * 60;

export type ForecastHour = { time: string; temperatureC: number; feelsLikeC: number; windKmh: number; precipitationChancePct: number | null };
export type ForecastDay = { date: string; sunrise: string | null; sunset: string | null };
export type OpenMeteoForecast = { timezone: string; utcOffsetSeconds: number; hours: ForecastHour[]; days: ForecastDay[] };

type Raw = {
  timezone?: string;
  utc_offset_seconds?: number;
  hourly?: {
    time?: string[];
    temperature_2m?: (number | null)[];
    apparent_temperature?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    precipitation_probability?: (number | null)[];
  };
  daily?: { time?: string[]; sunrise?: string[]; sunset?: string[] };
};

/** Local "YYYY-MM-DDTHH:MM" + fixed offset → UTC ISO. */
const localToIso = (local: string, offsetSec: number) => new Date(Date.parse(`${local}:00Z`) - offsetSec * 1000).toISOString();

/** Parses a forecast response requested with timezone=auto (local wall times + utc_offset_seconds). */
export function parseOpenMeteo(body: unknown): OpenMeteoForecast {
  const r = body as Raw;
  const off = r.utc_offset_seconds ?? 0;
  const h = r.hourly ?? {};
  const hours: ForecastHour[] = [];
  (h.time ?? []).forEach((t, i) => {
    const temp = h.temperature_2m?.[i];
    const feels = h.apparent_temperature?.[i];
    if (temp === null || temp === undefined) return;
    hours.push({
      time: localToIso(t, off),
      temperatureC: temp,
      feelsLikeC: feels ?? temp,
      windKmh: h.wind_speed_10m?.[i] ?? 0,
      precipitationChancePct: h.precipitation_probability?.[i] ?? null,
    });
  });
  const d = r.daily ?? {};
  const days: ForecastDay[] = (d.time ?? []).map((date, i) => ({
    date,
    sunrise: d.sunrise?.[i] ? localToIso(d.sunrise[i]!, off) : null,
    sunset: d.sunset?.[i] ? localToIso(d.sunset[i]!, off) : null,
  }));
  return { timezone: r.timezone ?? "UTC", utcOffsetSeconds: off, hours, days };
}

export function openMeteoUrl(lat: string, lng: string, startDate: string, endDate: string, base = OPENMETEO_BASE): string {
  const u = new URL(`${base.replace(/\/$/, "")}/forecast`);
  u.searchParams.set("latitude", lat);
  u.searchParams.set("longitude", lng);
  u.searchParams.set("hourly", "temperature_2m,apparent_temperature,wind_speed_10m,precipitation_probability");
  u.searchParams.set("daily", "sunrise,sunset");
  u.searchParams.set("timezone", "auto");
  u.searchParams.set("wind_speed_unit", "kmh");
  u.searchParams.set("start_date", startDate);
  u.searchParams.set("end_date", endDate);
  return u.toString();
}

const day = (d: Date, plus: number) => new Date(d.getTime() + plus * 86400e3).toISOString().slice(0, 10);

export function createOpenMeteoClient(opts: KeylessClientOpts) {
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as NonNullable<KeylessClientOpts["fetchImpl"]>);
  return {
    /** 3-day window (UTC day of `around` ± 1) so the local day is always covered; cached 30 min per rounded point + day. */
    async forecastAround(lat: number, lng: number, around: Date): Promise<OpenMeteoForecast> {
      const la = roundCoord(lat);
      const lo = roundCoord(lng);
      const utcDay = day(around, 0);
      return cached(opts.redis, `extras:om:${la}:${lo}:${utcDay}`, OPENMETEO_CACHE_TTL_SEC, async () => {
        const body = await getJson(fetchImpl, openMeteoUrl(la, lo, day(around, -1), day(around, 1), opts.base), opts.timeoutMs);
        const f = parseOpenMeteo(body);
        if (!f.hours.length) throw err("UNAVAILABLE", "No forecast for this time");
        return f;
      });
    },
  };
}
export type OpenMeteoClient = ReturnType<typeof createOpenMeteoClient>;
