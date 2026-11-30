import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FetchLike } from "@pw/providers";

/** Recorded open-source JSON captured by `pnpm --filter @pw/providers capture:open` (no network in tests). */
export const OPEN_DIR = join(import.meta.dirname, "..", "..", "..", "packages", "providers", "test", "fixtures", "open");
export const recorded = (date: string, file: string): unknown => JSON.parse(readFileSync(join(OPEN_DIR, date, file), "utf8"));

/**
 * Fake fetch for the open sources: maps request URLs to recorded files of `date` (scoreboards by slug + dates, summaries by
 * event id, TheSportsDB eventsday by league + day). Unknown dates answer an empty board. `override` patches bodies per URL.
 */
export function recordedOpenFetch(date: string, override?: (url: URL, body: unknown) => unknown) {
  const calls: string[] = [];
  const day = date.replace(/-/g, "");
  const f: FetchLike = async (raw) => {
    calls.push(raw);
    const u = new URL(raw);
    let body: unknown = { events: [] };
    const sb = /\/soccer\/([^/]+)\/scoreboard$/.exec(u.pathname);
    const sm = /\/soccer\/([^/]+)\/summary$/.exec(u.pathname);
    if (sb && u.searchParams.get("dates") === day) {
      const file = join(OPEN_DIR, date, `espn-${sb[1]}.json`);
      if (existsSync(file)) body = JSON.parse(readFileSync(file, "utf8"));
    } else if (sm) {
      const file = join(OPEN_DIR, date, `espn-summary-${sm[1]}-${u.searchParams.get("event")}.json`);
      body = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    } else if (u.pathname.endsWith("/eventsday.php")) {
      body = { events: null };
      if (u.searchParams.get("d") === date) {
        const key = { "4823": "kuw.1", "4663": "qat.1", "4678": "uae.1", "5190": "kuw.emir_cup", "5189": "kuw.crown_prince_cup" }[u.searchParams.get("l") ?? ""];
        const file = key ? join(OPEN_DIR, date, `tsdb-${key}.json`) : "";
        if (file && existsSync(file)) body = JSON.parse(readFileSync(file, "utf8"));
      }
    } else if (u.pathname.endsWith("/searchteams.php")) {
      body = { teams: null };
    }
    if (override) body = override(u, body);
    const text = JSON.stringify(body);
    return {
      status: 200,
      headers: { get: () => null },
      json: async () => JSON.parse(text),
      text: async () => text,
      arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
    };
  };
  return { f, calls };
}

/** Logo fetch that always fails (provider URL fallback) or returns a 1-byte PNG. */
export const failingMedia: FetchLike = async () => ({
  status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "", arrayBuffer: async () => new ArrayBuffer(0),
});
export const okMedia: FetchLike = async () => ({
  status: 200, headers: { get: (n: string) => (n === "content-type" ? "image/png" : null) }, json: async () => ({}), text: async () => "",
  arrayBuffer: async () => new Uint8Array([137]).buffer as ArrayBuffer,
});

/** In-memory logo storage. */
export function memoryStorage() {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    exists: async (k: string) => objects.has(k),
    put: async (k: string, b: unknown) => void objects.set(k, Buffer.from(b as Uint8Array)),
  };
}
