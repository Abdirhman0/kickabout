// Small helpers for the keyless extras providers (Open-Meteo, Aladhan): JSON GET with timeout + Redis cache.
import type { Redis } from "ioredis";
import { err } from "@pw/contracts";
import type { FetchLike } from "./hosts.ts";

export type KeylessClientOpts = { redis: Redis; fetchImpl?: FetchLike; base?: string; timeoutMs?: number };

/** GET a JSON document; any network error / non-2xx becomes AppError UNAVAILABLE (503). */
export async function getJson(fetchImpl: FetchLike, url: string, timeoutMs = 10_000): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { headers: { accept: "application/json" }, signal: ctrl.signal });
    if (res.status < 200 || res.status >= 300) throw err("UNAVAILABLE", `Upstream answered ${res.status}`);
    return await res.json();
  } catch (e) {
    if ((e as { code?: string }).code === "UNAVAILABLE") throw e;
    throw err("UNAVAILABLE", "Upstream unreachable");
  } finally {
    clearTimeout(t);
  }
}

/** Read-through Redis cache for parsed provider results. */
export async function cached<T>(redis: Redis, key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  const hit = await redis.get(key);
  if (hit) return JSON.parse(hit) as T;
  const value = await load();
  await redis.set(key, JSON.stringify(value), "EX", ttlSec);
  return value;
}

/** ~1.1 km grid so nearby requests share a cache entry. */
export const roundCoord = (v: number): string => (Math.round(v * 100) / 100).toFixed(2);

/** Offset (ms) of an IANA zone from UTC at a given instant. */
export function tzOffsetMs(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(at.getTime() / 1000) * 1000;
}

/** Wall-clock "YYYY-MM-DD" + "HH:MM" in `timeZone` → UTC instant. */
export function zonedToUtc(date: string, hhmm: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = hhmm.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let off = tzOffsetMs(timeZone, new Date(guess));
  const second = tzOffsetMs(timeZone, new Date(guess - off));
  if (second !== off) off = second;
  return new Date(guess - off);
}

/** Local calendar date (YYYY-MM-DD) of an instant in `timeZone`. */
export function localDate(at: Date, timeZone: string): string {
  return new Date(at.getTime() + tzOffsetMs(timeZone, at)).toISOString().slice(0, 10);
}
