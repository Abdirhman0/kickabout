// Heat & weather + prayer-time routes (read-only proxies over Open-Meteo / Aladhan with Redis caching).
import type { FastifyInstance } from "fastify";
import {
  PrayerClashQuery, PrayerTimesQuery, WeatherQuery, err, heatRiskFor, prayerClashes,
  type PrayerClashDTO, type PrayerTime, type PrayerTimesDTO, type WeatherDTO, type WeatherSlot,
} from "@pw/contracts";
import { aladhanMethodFor, localDate, type OpenMeteoForecast } from "@pw/providers";
import type { Deps } from "../../lib/deps.ts";
import { query } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { extrasContext } from "./context.ts";

const HOUR = 3600e3;
export const FORECAST_DAYS_AHEAD = 15;
/** A suggested slot must be at least this much cooler (°C, effective temperature). */
export const COOLER_BY_C = 2;
/** Suggested slots are whole hours from 06:00 to 23:00 local. */
const FIRST_HOUR = 6;
const LAST_HOUR = 23;

const effective = (h: { temperatureC: number; feelsLikeC: number }) => Math.max(h.temperatureC, h.feelsLikeC);

/** Pure: forecast + requested instant → weather card (heat risk + up to 3 cooler hours the same local day). */
export function buildWeather(f: OpenMeteoForecast, at: Date, now: Date): WeatherDTO {
  const t = at.getTime();
  const cur = f.hours.find((h) => Date.parse(h.time) <= t && t < Date.parse(h.time) + HOUR);
  if (!cur) throw err("UNAVAILABLE", "No forecast for this time");
  const off = f.utcOffsetSeconds * 1000;
  const localDay = (ms: number) => new Date(ms + off).toISOString().slice(0, 10);
  const localHour = (ms: number) => new Date(ms + off).getUTCHours();
  const dayKey = localDay(t);
  const day = f.days.find((d) => d.date === dayKey);
  const heatRisk = heatRiskFor(cur.feelsLikeC, cur.temperatureC);

  let coolerSlots: WeatherSlot[] = [];
  if (heatRisk !== "none") {
    const fromMs = Math.floor(now.getTime() / HOUR) * HOUR;
    coolerSlots = f.hours
      .filter((h) => {
        const ms = Date.parse(h.time);
        const lh = localHour(ms);
        return localDay(ms) === dayKey && ms >= fromMs && h.time !== cur.time && lh >= FIRST_HOUR && lh <= LAST_HOUR && effective(h) <= effective(cur) - COOLER_BY_C;
      })
      .sort((a, b) => effective(a) - effective(b) || Math.abs(Date.parse(a.time) - t) - Math.abs(Date.parse(b.time) - t))
      .slice(0, 3)
      .map((h) => ({ startsAt: h.time, temperatureC: h.temperatureC, feelsLikeC: h.feelsLikeC, heatRisk: heatRiskFor(h.feelsLikeC, h.temperatureC) }));
  }
  return {
    at: at.toISOString(),
    hourStartsAt: cur.time,
    timezone: f.timezone,
    temperatureC: cur.temperatureC,
    feelsLikeC: cur.feelsLikeC,
    windKmh: cur.windKmh,
    precipitationChancePct: cur.precipitationChancePct,
    sunrise: day?.sunrise ?? null,
    sunset: day?.sunset ?? null,
    heatRisk,
    coolerSlots,
    source: "open-meteo",
  };
}

export default async function conditionRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get("/extras/weather", async (req): Promise<WeatherDTO> => {
    requireUser(req);
    const q = query(req, WeatherQuery);
    const at = new Date(q.at);
    const c = extrasContext(deps);
    const now = c.now().getTime();
    if (at.getTime() < now - 24 * HOUR || at.getTime() > now + FORECAST_DAYS_AHEAD * 24 * HOUR) {
      throw err("BAD_REQUEST", `Forecasts cover the last day to ${FORECAST_DAYS_AHEAD} days ahead`);
    }
    const f = await c.openMeteo.forecastAround(q.lat, q.lng, at);
    return buildWeather(f, at, new Date(now));
  });

  app.get("/extras/prayer-times", async (req): Promise<PrayerTimesDTO> => {
    requireUser(req);
    const q = query(req, PrayerTimesQuery);
    return extrasContext(deps).aladhan.timings(q.lat, q.lng, q.date, aladhanMethodFor(q.lat, q.lng, q.country));
  });

  app.get("/extras/prayer-clash", async (req): Promise<PrayerClashDTO> => {
    requireUser(req);
    const q = query(req, PrayerClashQuery);
    const { aladhan } = extrasContext(deps);
    const method = aladhanMethodFor(q.lat, q.lng, q.country);
    const start = new Date(q.start);
    const end = new Date(start.getTime() + q.durationMin * 60e3);
    // First call learns the location's timezone; then make sure every local day the window touches is loaded.
    const first = await aladhan.timings(q.lat, q.lng, start.toISOString().slice(0, 10), method);
    const dates = new Set([localDate(start, first.timezone), localDate(end, first.timezone)]);
    const all: PrayerTime[] = dates.has(first.date) ? [...first.times] : [];
    for (const d of dates) if (d !== first.date) all.push(...(await aladhan.timings(q.lat, q.lng, d, method)).times);
    const clashes = prayerClashes(all, start, end).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return { start: start.toISOString(), end: end.toISOString(), timezone: first.timezone, method: first.method, clashes, clear: clashes.length === 0 };
  });
}
