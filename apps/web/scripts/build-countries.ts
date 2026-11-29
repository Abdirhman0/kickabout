/**
 * Builds the globe's country layer from Natural Earth admin-0 1:50m (public domain / CC0):
 *   $DATA_DIR/naturalearth/ne_50m_admin_0_countries.geojson
 *   (https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_admin_0_countries.geojson)
 * → apps/web/public/geo/countries-50m.json (committed): borders as rings rounded to 0.01° (~1 km), duplicate points
 *   dropped, names en/tr/ar, label anchor (LABEL_X/Y) and MIN_LABEL. 1:50m keeps small states (Kuwait, Qatar, Bahrain).
 * Run: DATA_DIR=… pnpm --filter @pw/web build:countries
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Pos = [number, number];
type Geometry = { type: "Polygon"; coordinates: Pos[][] } | { type: "MultiPolygon"; coordinates: Pos[][][] };
type Feature = { properties: Record<string, string | number | null>; geometry: Geometry };

export type CountryOut = {
  iso2: string;
  en: string;
  tr: string;
  ar: string;
  lx: number;
  ly: number;
  minLabel: number;
  rings: number[][];
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Flattened ring [lng0, lat0, lng1, lat1, …], rounded, consecutive duplicates removed; tiny rings (< 4 points) dropped. */
export function compactRing(ring: Pos[]): number[] | null {
  const out: number[] = [];
  let pl = NaN;
  let pa = NaN;
  for (const [lng, lat] of ring) {
    const a = r2(lng);
    const b = r2(lat);
    if (a === pl && b === pa) continue;
    out.push(a, b);
    pl = a;
    pa = b;
  }
  return out.length >= 8 ? out : null;
}

export function convert(features: Feature[]): CountryOut[] {
  const out: CountryOut[] = [];
  for (const f of features) {
    const p = f.properties;
    const iso = String(p.ISO_A2 !== "-99" ? p.ISO_A2 : p.ISO_A2_EH);
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    const rings = polys.map((poly) => compactRing(poly[0]!)).filter((r): r is number[] => !!r);
    if (!rings.length) continue;
    out.push({
      iso2: iso === "-99" ? "" : iso,
      en: String(p.NAME_EN ?? p.NAME),
      tr: String(p.NAME_TR ?? p.NAME_EN ?? p.NAME),
      ar: String(p.NAME_AR ?? p.NAME_EN ?? p.NAME),
      lx: r2(Number(p.LABEL_X)),
      ly: r2(Number(p.LABEL_Y)),
      minLabel: Number(p.MIN_LABEL ?? 5),
      rings,
    });
  }
  return out.sort((a, b) => a.minLabel - b.minLabel || a.en.localeCompare(b.en));
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const dataDir = process.env.DATA_DIR ?? resolve(here, "../../../data/raw");
  const src = join(dataDir, "naturalearth", "ne_50m_admin_0_countries.geojson");
  const gj = JSON.parse(readFileSync(src, "utf8")) as { features: Feature[] };
  const countries = convert(gj.features);
  const outDir = join(here, "..", "public", "geo");
  mkdirSync(outDir, { recursive: true });
  const body = JSON.stringify({ source: "Natural Earth 1:50m admin-0 countries (public domain)", countries });
  writeFileSync(join(outDir, "countries-50m.json"), body);
  console.log(`build-countries: ${countries.length} countries, ${(body.length / 1024).toFixed(0)} KB`);
}

if (/build-countries\.ts$/.test(process.argv[1] ?? "")) main();
