// Open-Meteo + Aladhan clients against recorded responses (captured live 2026-11-29 for Salmiya 29.33,48.08 and
// Istanbul 41.01,28.98). No network: fetch is a stub, Redis is an in-memory stand-in.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Redis } from "ioredis";
import { describe, expect, it } from "vitest";
import {
  ALADHAN_CACHE_TTL_SEC, OPENMETEO_CACHE_TTL_SEC, aladhanMethodFor, aladhanUrl, countryFor, createAladhanClient, createOpenMeteoClient,
  localDate, openMeteoUrl, parseOpenMeteo, zonedToUtc, type FetchLike,
} from "../src/index.ts";

const load = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

function memRedis() {
  const m = new Map<string, { v: string; ttl: number }>();
  return {
    store: m,
    redis: {
      get: async (k: string) => m.get(k)?.v ?? null,
      set: async (k: string, v: string, _ex: string, ttl: number) => (m.set(k, { v, ttl }), "OK"),
    } as unknown as Redis,
  };
}
function stubFetch(body: string, status = 200) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    return {
      status,
      headers: { get: () => null },
      json: async () => JSON.parse(body) as unknown,
      text: async () => body,
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };
  return { calls, fetchImpl };
}

describe("Open-Meteo client", () => {
  it("parses local hourly/daily times into UTC", () => {
    const f = parseOpenMeteo(JSON.parse(load("openmeteo-salmiya.json")));
    expect(f.timezone).toBe("Asia/Kuwait");
    expect(f.utcOffsetSeconds).toBe(10800);
    expect(f.hours).toHaveLength(24);
    expect(f.hours[0]).toEqual({ time: "2026-11-29T21:00:00.000Z", temperatureC: 22.2, feelsLikeC: 23.1, windKmh: 8.6, precipitationChancePct: 0 });
    expect(f.days[0]).toEqual({ date: "2026-11-30", sunrise: "2026-11-30T03:23:00.000Z", sunset: "2026-11-30T13:49:00.000Z" });
  });

  it("requests a 3-day window for the rounded point and caches 30 min", async () => {
    const { redis, store } = memRedis();
    const { calls, fetchImpl } = stubFetch(load("openmeteo-salmiya.json"));
    const om = createOpenMeteoClient({ redis, fetchImpl });
    const at = new Date("2026-11-30T12:00:00Z");
    await om.forecastAround(29.3312, 48.0791, at);
    await om.forecastAround(29.3298, 48.0803, at); // same ~1 km cell
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe(openMeteoUrl("29.33", "48.08", "2026-11-29", "2026-12-01"));
    expect(calls[0]).toContain("timezone=auto");
    expect([...store.values()][0]!.ttl).toBe(OPENMETEO_CACHE_TTL_SEC);
  });

  it("maps upstream failures to UNAVAILABLE", async () => {
    const { redis } = memRedis();
    const om = createOpenMeteoClient({ redis, fetchImpl: stubFetch("{}", 500).fetchImpl });
    await expect(om.forecastAround(29.33, 48.08, new Date())).rejects.toMatchObject({ code: "UNAVAILABLE", status: 503 });
  });
});

describe("Aladhan client", () => {
  it("picks the calculation method by country (Kuwait 9, Turkey 13, else MWL 3)", () => {
    expect(countryFor(29.33, 48.08)).toBe("KW");
    expect(countryFor(41.01, 28.98)).toBe("TR");
    expect(aladhanMethodFor(29.33, 48.08)).toBe(9);
    expect(aladhanMethodFor(41.01, 28.98)).toBe(13);
    expect(aladhanMethodFor(51.5, -0.12)).toBe(3);
    expect(aladhanMethodFor(51.5, -0.12, "TR")).toBe(13);
  });

  it("fetches timings once per day per rounded location", async () => {
    const { redis, store } = memRedis();
    const { calls, fetchImpl } = stubFetch(load("aladhan-salmiya.json"));
    const al = createAladhanClient({ redis, fetchImpl });
    const a = await al.timings(29.3312, 48.0791, "2026-11-30", 9);
    const b = await al.timings(29.33, 48.08, "2026-11-30", 9);
    expect(a).toEqual(b);
    expect(calls).toEqual([aladhanUrl("29.33", "48.08", "2026-11-30", 9)]);
    expect(calls[0]).toContain("/timings/30-11-2026?");
    expect([...store.values()][0]!.ttl).toBe(ALADHAN_CACHE_TTL_SEC);
    expect(a.times.map((t) => t.name)).toEqual(["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"]);
  });

  it("rejects a non-200 envelope", async () => {
    const { redis } = memRedis();
    const al = createAladhanClient({ redis, fetchImpl: stubFetch(JSON.stringify({ code: 400, status: "Bad Request", data: "x" })).fetchImpl });
    await expect(al.timings(29.33, 48.08, "2026-11-30", 9)).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });
});

describe("time zone helpers", () => {
  it("converts wall-clock times both ways", () => {
    expect(zonedToUtc("2026-11-30", "14:30", "Asia/Kuwait").toISOString()).toBe("2026-11-30T11:30:00.000Z");
    expect(zonedToUtc("2026-07-01", "12:00", "Europe/London").toISOString()).toBe("2026-07-01T11:00:00.000Z"); // BST
    expect(localDate(new Date("2026-11-30T22:30:00Z"), "Asia/Kuwait")).toBe("2026-12-01");
  });
});
