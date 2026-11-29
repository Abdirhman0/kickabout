/**
 * Historical replay bundles (§6.6): API-Football-shaped `/fixtures?ids=` bodies stored on disk, so a historical replay
 * needs ZERO provider calls when a bundle exists. Locations (first match wins):
 *   1. data/seed/historical/<date>/   (committed; e.g. the StatsBomb Open Data bundle 2016-02-06)
 *   2. $DATA_DIR/historical/<date>/   (built at runtime from 2 provider calls when a key exists)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, repoRoot } from "@pw/runtime";
import { parseAfFixtures } from "./adapters/apifootball.ts";
import type { ProviderFixtureDetail, XrefProvider } from "./types.ts";

export type BundleVenue = { name: string; city: string; lat: number; lng: number; capacity: number };
export type BundleTimeline = { keys: string[]; fixtures: Record<string, { m: number; p: number; h: (number | string | null)[]; a: (number | string | null)[] }[]> };
export type BundleMeta = { date: string; source: string; attribution?: string; idNamespace?: { fixture?: string } };
export type HistoricalBundle = {
  date: string;
  dir: string;
  meta: BundleMeta;
  provider: XrefProvider;
  fixtures: ProviderFixtureDetail[];
  timeline: BundleTimeline | null;
};

export const bundleRoots = (): string[] => [join(repoRoot(), "data", "seed", "historical"), join(env.str("DATA_DIR", join(repoRoot(), "data", "raw")), "historical")];

const readJson = <T>(p: string): T | null => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : null);

export function listBundleDates(): string[] {
  const out = new Set<string>();
  for (const root of bundleRoots()) {
    if (!existsSync(root)) continue;
    for (const d of readdirSync(root)) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && existsSync(join(root, d, "fixtures-ids.json"))) out.add(d);
  }
  return [...out].sort();
}

export function loadHistoricalBundle(date: string, fixtureIds?: number[]): HistoricalBundle | null {
  for (const root of bundleRoots()) {
    const dir = join(root, date);
    const body = readJson<unknown>(join(dir, "fixtures-ids.json"));
    if (!body) continue;
    const meta = readJson<BundleMeta>(join(dir, "meta.json")) ?? { date, source: "apifootball" };
    const provider: XrefProvider = meta.idNamespace?.fixture === "statsbomb" ? "statsbomb" : "apifootball";
    const venues = readJson<Record<string, BundleVenue>>(join(dir, "venues.json")) ?? {};
    let fixtures = parseAfFixtures(body, provider).map((f) => {
      const v = f.venue?.id ? venues[f.venue.id] : undefined;
      return {
        ...f,
        venue: f.venue ? { ...f.venue, lat: v?.lat ?? null, lng: v?.lng ?? null, capacity: v?.capacity ?? null, city: f.venue.city ?? v?.city ?? null } : null,
        details: f.details ?? { events: [], lineups: [], stats: [] },
      };
    });
    if (fixtureIds?.length) fixtures = fixtures.filter((f) => fixtureIds.includes(Number(f.id)));
    return { date, dir, meta, provider, fixtures, timeline: readJson<BundleTimeline>(join(dir, "timeline.json")) };
  }
  return null;
}

/** Saves a provider-built bundle (2-call path) into $DATA_DIR/historical/<date>/. */
export function saveHistoricalBundle(date: string, idsBody: unknown, dateBody: unknown): string {
  const dir = join(bundleRoots()[1]!, date);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "fixtures-ids.json"), JSON.stringify(idsBody));
  writeFileSync(join(dir, "fixtures-date.json"), JSON.stringify(dateBody));
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ date, source: "apifootball", idNamespace: { fixture: "apifootball" } }));
  return dir;
}
