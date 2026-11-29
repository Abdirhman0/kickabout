/** Pure globe helpers (no Cesium import) — LOD table, overlay prioritisation, glow curve, clustering. */

export type Lod = "cluster" | "dots" | "mini" | "card" | "stadium";

/** §11.2 level of detail by camera height (metres above the ellipsoid). */
export const LOD_THRESHOLDS = {
  cluster: 8_000_000,
  mini: 1_500_000,
  card: 150_000,
  stadium: 20_000,
} as const;

export function lodForHeight(h: number): Lod {
  if (h > LOD_THRESHOLDS.cluster) return "cluster";
  if (h > LOD_THRESHOLDS.mini) return "dots";
  if (h > LOD_THRESHOLDS.card) return "mini";
  if (h > LOD_THRESHOLDS.stadium) return "card";
  return "stadium";
}

export const MAX_OVERLAYS = 40;

export type OverlayCandidate = { id: string; x: number; y: number; followed: boolean; live: boolean };

/**
 * Overlay priority (§11.2): followed > live > nearest to screen centre. Candidates must already be on-screen and
 * not occluded. Returns at most `max` ids, highest priority first.
 */
export function prioritize(
  c: OverlayCandidate[],
  cx: number,
  cy: number,
  max = MAX_OVERLAYS,
): OverlayCandidate[] {
  const d2 = (o: OverlayCandidate) => (o.x - cx) ** 2 + (o.y - cy) ** 2;
  return [...c]
    .sort(
      (a, b) =>
        Number(b.followed) - Number(a.followed) ||
        Number(b.live) - Number(a.live) ||
        d2(a) - d2(b) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, max);
}

/**
 * Greedy declutter on an already prioritised list: drops an overlay whose anchor lies inside the box of a higher-priority
 * one (e.g. a finished replay row at the same venue as a live one), so the more important overlay stays readable.
 */
export function declutter<T extends { x: number; y: number }>(sorted: T[], w: number, h: number): T[] {
  const kept: T[] = [];
  for (const c of sorted)
    if (!kept.some((k) => Math.abs(k.x - c.x) < w && Math.abs(k.y - c.y) < h)) kept.push(c);
  return kept;
}

/** Goal glow (§11.2): 3 pulses over 2.4 s; each pulse pixelSize 10 → 34 → 12. */
export const GLOW_MS = 2_400;
export const GLOW_PULSES = 3;
export const REDUCED_GLOW_MS = 3_000;

export function glowAt(elapsedMs: number, reduced = false): { size: number; halo: number; active: boolean } {
  if (reduced)
    return elapsedMs < REDUCED_GLOW_MS
      ? { size: 18, halo: 0.6, active: true }
      : { size: 10, halo: 0, active: false };
  if (elapsedMs >= GLOW_MS || elapsedMs < 0) return { size: 10, halo: 0, active: false };
  const per = GLOW_MS / GLOW_PULSES;
  const p = (elapsedMs % per) / per; // 0..1 within the pulse
  const size = p < 0.4 ? 10 + (34 - 10) * (p / 0.4) : 34 + (12 - 34) * ((p - 0.4) / 0.6);
  const fade = 1 - elapsedMs / GLOW_MS; // overall fade over 2.4 s
  const halo = fade * (p < 0.4 ? p / 0.4 : 1 - (p - 0.4) / 0.6);
  return { size, halo, active: true };
}

export type ClusterInput = { id: string; iso2: string | null; lat: number; lng: number; live: boolean };
export type Cluster = { key: string; lat: number; lng: number; total: number; live: number; ids: string[] };

/** Country clusters for the far LOD: one marker per country at the mean position of its fixtures. */
export function clusterByCountry(items: ClusterInput[]): Cluster[] {
  const m = new Map<string, Cluster & { sx: number; sy: number; sz: number }>();
  for (const f of items) {
    const key = f.iso2 ?? "??";
    let c = m.get(key);
    if (!c) m.set(key, (c = { key, lat: 0, lng: 0, total: 0, live: 0, ids: [], sx: 0, sy: 0, sz: 0 }));
    // average on the unit sphere so clusters near the antimeridian stay correct
    const la = (f.lat * Math.PI) / 180;
    const lo = (f.lng * Math.PI) / 180;
    c.sx += Math.cos(la) * Math.cos(lo);
    c.sy += Math.cos(la) * Math.sin(lo);
    c.sz += Math.sin(la);
    c.total++;
    if (f.live) c.live++;
    c.ids.push(f.id);
  }
  return [...m.values()].map(({ sx, sy, sz, ...c }) => ({
    ...c,
    lat: (Math.atan2(sz, Math.hypot(sx, sy)) * 180) / Math.PI,
    lng: (Math.atan2(sy, sx) * 180) / Math.PI,
  }));
}

/**
 * Fly-to camera target: the brief's `fromDegrees(lng, lat, 2500)` with pitch −35° looks *past* a point directly below the
 * camera, so the camera is placed 2500/tan(35°) ≈ 3.57 km south of the venue to keep it in the centre of the view.
 */
export function flyToTarget(
  lat: number,
  lng: number,
  height = 2_500,
  pitchDeg = -35,
): { lat: number; lng: number; height: number } {
  const back = height / Math.tan((Math.abs(pitchDeg) * Math.PI) / 180);
  return { lat: lat - back / 111_320, lng, height };
}
