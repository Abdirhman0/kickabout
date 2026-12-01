import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MlMap, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { themes } from "@pw/design-tokens";
import { hash32, KIT_COLOURS } from "@pw/ui";

type FeatureCollection = { type: "FeatureCollection"; features: { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: Record<string, unknown> }[] };

/** OpenFreeMap positron (MapLibre style v8), recoloured to the Kickabout "Matchday Paper" tokens at runtime. */
export const MAP_STYLE_URL: string = (import.meta.env.VITE_MAP_STYLE_URL as string | undefined) ?? "https://tiles.openfreemap.org/styles/positron";
// MapLibre 6 loads its tile worker from a separate module; Vite pre-bundling breaks the default relative URL.
if (typeof window !== "undefined" && typeof Worker !== "undefined") maplibregl.setWorkerUrl(workerUrl);

export const OSM_ATTRIBUTION = "© OpenStreetMap contributors · OpenFreeMap";

export type MapTheme = "light" | "dark";
type Layer = StyleSpecification["layers"][number];

/** Map-only colours (land use, water) that sit between the semantic tokens; quiet, printed-map feel. */
const MAP_EXTRA: Record<MapTheme, { water: string; waterway: string; park: string; building: string; road: string; roadMajor: string; casing: string; boundary: string }> = {
  light: { water: "#CFDDE0", waterway: "#BCCFD3", park: "#E1E8D6", building: "#E6E1D4", road: "#FFFFFF", roadMajor: "#FFFFFF", casing: "#DDD7C9", boundary: "#B9B2A3" },
  dark: { water: "#16232A", waterway: "#1B2B33", park: "#18221C", building: "#202422", road: "#2A2F2C", roadMajor: "#343A36", casing: "#1B1E1C", boundary: "#4A504B" },
};

/** Pure: maps every paint colour of a light basemap onto the Kickabout palette for a theme (no gradients, quiet labels). */
export function kickaboutStyle(style: StyleSpecification, theme: MapTheme = "light"): StyleSpecification {
  const c = themes[theme];
  const x = MAP_EXTRA[theme];
  const pick = (id: string, type: string): Record<string, unknown> => {
    if (type === "background") return { "background-color": c.bg };
    if (/water/.test(id) && type === "fill") return { "fill-color": x.water };
    if (/waterway/.test(id) && type === "line") return { "line-color": x.waterway };
    if (/park|wood|grass|glacier|ice_shelf/.test(id) && type === "fill") return { "fill-color": x.park };
    if (/building/.test(id) && type === "fill") return { "fill-color": x.building, "fill-outline-color": x.casing };
    if (/residential|aeroway-area|pier/.test(id) && type === "fill") return { "fill-color": c.bg };
    if (/boundary/.test(id)) return { "line-color": x.boundary };
    if (/rail/.test(id)) return { "line-color": x.casing };
    if (/motorway|major|trunk/.test(id) && type === "line") return { "line-color": /casing/.test(id) ? x.casing : x.roadMajor };
    if (type === "line") return { "line-color": /casing/.test(id) ? x.casing : x.road };
    if (type === "fill") return { "fill-color": c.bg };
    return {};
  };
  const layers = style.layers.filter((l) => !/shield/.test(l.id)).map((l): Layer => {
    const paint = { ...((l as { paint?: Record<string, unknown> }).paint ?? {}), ...pick(l.id, l.type) };
    if (l.type === "symbol") {
      const major = /city|country|state|town/.test(l.id);
      Object.assign(paint, { "text-color": major ? c.ink : c["ink-muted"], "text-halo-color": c.bg, "text-halo-width": 1.2 });
      // Latin labels only (no RTL shaping plugin is loaded — see DECISIONS P-map)
      const layout = { ...((l as { layout?: Record<string, unknown> }).layout ?? {}) };
      if (layout["text-field"]) layout["text-field"] = ["coalesce", ["get", "name:latin"], ["get", "name_en"], ["get", "name"]];
      return { ...l, paint, layout } as Layer;
    }
    return { ...l, paint } as Layer;
  });
  return { ...style, layers };
}
/** v1 name, kept for the onboarding pin picker (which calls it for dark mode only). */
export const floodlightStyle = (style: StyleSpecification): StyleSpecification => kickaboutStyle(style, "dark");

/** Resolved theme of the document right now (data-theme wins, else the OS preference). */
export function currentTheme(): MapTheme {
  if (typeof document === "undefined") return "light";
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "dark" || t === "light") return t;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const raw: { p: Promise<StyleSpecification> | null } = { p: null };
const fallback = (theme: MapTheme): StyleSpecification => ({ version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": themes[theme].bg } }] });
function loadStyle(theme: MapTheme): Promise<StyleSpecification> {
  raw.p ??= fetch(MAP_STYLE_URL).then((r) => (r.ok ? (r.json() as Promise<StyleSpecification>) : Promise.reject(new Error(String(r.status)))));
  return raw.p
    .then((s) => kickaboutStyle(structuredClone(s), theme))
    .catch(() => {
      raw.p = null;
      return fallback(theme);
    });
}

const SHIELD = "M16 1.5 28.5 5v10.2c0 7.6-5.4 13-12.5 15.3C8.9 28.2 3.5 22.8 3.5 15.2V5Z";

/** Canvas twin of the kit's `GeneratedCrest` (same seed → same kit colours and pattern) for map symbol images. */
export function crestImage(seed: number, code: string, px = 64): ImageData | null {
  if (typeof document === "undefined") return null;
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const ctx = cv.getContext("2d");
  if (!ctx) return null;
  const h = seed >>> 0;
  const [a, ink] = KIT_COLOURS[h % KIT_COLOURS.length]!;
  const [b] = KIT_COLOURS[(Math.floor(h / 11) + 3) % KIT_COLOURS.length]!;
  const pattern = Math.floor(h / 7) % 4;
  ctx.scale(px / 32, px / 32);
  const shield = new Path2D(SHIELD);
  ctx.save();
  ctx.clip(shield);
  ctx.fillStyle = a;
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = b;
  if (pattern === 1) {
    ctx.beginPath();
    ctx.moveTo(-4, 6);
    ctx.lineTo(10, -4);
    ctx.lineTo(40, 26);
    ctx.lineTo(26, 36);
    ctx.fill();
  } else if (pattern === 2) ctx.fillRect(16, 0, 16, 32);
  else if (pattern === 3) ctx.fillRect(0, 20, 32, 5);
  ctx.restore();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke(shield);
  ctx.fillStyle = pattern === 0 ? ink : "#FFFFFF";
  ctx.font = `800 ${code.length > 2 ? 8.5 : 10}px "Big Shoulders Display", "Readex Pro", sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(code.toUpperCase().slice(0, 3), 16, 18.6);
  return ctx.getImageData(0, 0, px, px);
}

export type MapPin = {
  id: string;
  lat: number;
  lng: number;
  /** game = pickup game, group/team = crest, pitch = listed pitch, place = user-added place, home = your area, demand = heat dot, drop = picked spot */
  kind: "game" | "group" | "team" | "pitch" | "place" | "home" | "demand" | "drop";
  crestSeed?: number;
  code?: string;
  /** Short text on a game pin (free spots). */
  label?: string;
  weight?: number; // demand points
  muted?: boolean;
};

type Props = {
  center: { lat: number; lng: number };
  zoom?: number;
  pins: MapPin[];
  selectedId?: string | null;
  onPinClick?: (id: string) => void;
  onMapClick?: (p: { lat: number; lng: number }) => void;
  className?: string;
  ariaLabel: string;
  fitPins?: boolean;
  theme?: MapTheme;
};

const CLUSTERED = new Set<MapPin["kind"]>(["game", "group", "team", "pitch", "place"]);
const imgId = (p: MapPin) => (p.kind === "team" || p.kind === "group" ? `crest-${p.crestSeed ?? hash32(p.id)}-${p.code ?? ""}` : "");
const toGeo = (pins: MapPin[], selectedId?: string | null): FeatureCollection => ({
  type: "FeatureCollection",
  features: pins.map((p) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [p.lng, p.lat] },
    properties: { id: p.id, kind: p.kind === "team" ? "group" : p.kind, img: imgId(p), label: p.label ?? "", selected: p.id === selectedId ? 1 : 0, weight: p.weight ?? 1, muted: p.muted ? 1 : 0 },
  })),
});

/**
 * MapLibre map on token-recoloured OpenFreeMap tiles (light/dark). Games (kit orange discs with the free-spot count),
 * groups (generated crests) and pitches (green dots) share one clustered source; your area, demand dots and a dropped
 * pin sit on top unclustered. Attribution is always visible.
 */
export function PlayMap({ center, zoom = 12, pins, selectedId, onPinClick, onMapClick, className, ariaLabel, fitPins, theme = "light" }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const handlers = useRef({ onPinClick, onMapClick });
  handlers.current = { onPinClick, onMapClick };
  const fitted = useRef("");

  useEffect(() => {
    let cancelled = false;
    let map: MlMap | null = null;
    const c = themes[theme];
    void loadStyle(theme).then((style) => {
      if (cancelled || !ref.current) return;
      const m = new maplibregl.Map({
        container: ref.current,
        style,
        center: [center.lng, center.lat],
        zoom,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        cooperativeGestures: false,
      });
      map = m;
      m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: OSM_ATTRIBUTION }), "bottom-right");
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      m.touchZoomRotate.disableRotation();
      mapRef.current = m;
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__pwMap = m; // debugging aid in dev only
      m.on("load", () => {
        m.addSource("pins", { type: "geojson", data: toGeo([]), cluster: true, clusterRadius: 40, clusterMaxZoom: 13 });
        m.addSource("dots", { type: "geojson", data: toGeo([]) });
        const sel = (a: number, b: number) => ["case", ["==", ["get", "selected"], 1], a, b] as unknown as number;
        m.addLayer({ id: "demand", type: "circle", source: "dots", filter: ["==", ["get", "kind"], "demand"], paint: { "circle-color": c["warning-fill"], "circle-opacity": 0.4, "circle-radius": ["interpolate", ["linear"], ["get", "weight"], 1, 4, 10, 12], "circle-stroke-width": 0 } });
        m.addLayer({ id: "home", type: "circle", source: "dots", filter: ["==", ["get", "kind"], "home"], paint: { "circle-color": c.info, "circle-opacity": 0.14, "circle-radius": 26, "circle-stroke-color": c.info, "circle-stroke-width": 1.5 } });
        m.addLayer({ id: "cluster", type: "circle", source: "pins", filter: ["has", "point_count"], paint: { "circle-color": c.surface, "circle-stroke-color": c.ink, "circle-stroke-width": 1.5, "circle-radius": ["step", ["get", "point_count"], 15, 5, 19, 10, 23] } });
        m.addLayer({ id: "cluster-count", type: "symbol", source: "pins", filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-allow-overlap": true }, paint: { "text-color": c.ink } });
        m.addLayer({ id: "pitch", type: "circle", source: "pins", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "kind"], "pitch"]], paint: { "circle-color": ["case", ["==", ["get", "muted"], 1], c["ink-muted"], c.brand], "circle-radius": sel(9, 6.5), "circle-stroke-color": c.surface, "circle-stroke-width": 2 } });
        // user-added places: an info-blue disc with an ink ring, set apart from listed (green) pitches
        m.addLayer({ id: "place", type: "circle", source: "pins", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "kind"], "place"]], paint: { "circle-color": c.info, "circle-radius": sel(9, 7), "circle-stroke-color": c.surface, "circle-stroke-width": 2.5 } });
        m.addLayer({ id: "place-ring", type: "circle", source: "pins", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "kind"], "place"]], paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": sel(12, 10), "circle-stroke-color": c.info, "circle-stroke-width": 1.5 } });
        m.addLayer({ id: "crest", type: "symbol", source: "pins", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "kind"], "group"]], layout: { "icon-image": ["get", "img"], "icon-size": sel(0.74, 0.54), "icon-allow-overlap": true, "icon-anchor": "bottom" } });
        m.addLayer({ id: "game", type: "circle", source: "pins", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "kind"], "game"]], paint: { "circle-color": ["case", ["==", ["get", "muted"], 1], c["ink-muted"], c.action], "circle-radius": sel(15, 12), "circle-stroke-color": c.surface, "circle-stroke-width": 2.5 } });
        m.addLayer({ id: "game-label", type: "symbol", source: "pins", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "kind"], "game"]], layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true }, paint: { "text-color": c["action-ink"] } });
        m.addLayer({ id: "drop", type: "circle", source: "dots", filter: ["==", ["get", "kind"], "drop"], paint: { "circle-color": c.action, "circle-radius": 11, "circle-stroke-color": c.surface, "circle-stroke-width": 3 } });
        m.on("styleimagemissing", (e) => {
          const mm = /^crest-(\d+)-(.*)$/.exec(e.id);
          if (!mm || m.hasImage(e.id)) return;
          const img = crestImage(Number(mm[1]), mm[2] ?? "");
          if (img) m.addImage(e.id, img, { pixelRatio: 2 });
        });
        for (const layer of ["crest", "pitch", "place", "game"]) {
          m.on("click", layer, (e) => {
            const id = e.features?.[0]?.properties?.id as string | undefined;
            if (id) handlers.current.onPinClick?.(id);
          });
          m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
          m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
        }
        m.on("click", "cluster", async (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const src = m.getSource("pins") as GeoJSONSource;
          const z = await src.getClusterExpansionZoom(f.properties?.cluster_id as number);
          m.easeTo({ center: (f.geometry as unknown as { coordinates: [number, number] }).coordinates, zoom: z, duration: 220 });
        });
        m.on("click", (e) => {
          const hits = m.queryRenderedFeatures(e.point, { layers: ["crest", "pitch", "place", "game", "cluster"] });
          if (!hits.length) handlers.current.onMapClick?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
        });
        setReady(true);
      });
    });
    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
      setReady(false);
    };
    // the map is created once per theme; center/zoom changes are eased below
  }, [theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const p of pins) {
      const id = imgId(p);
      if (!id || map.hasImage(id)) continue;
      const img = crestImage(p.crestSeed ?? hash32(p.id), p.code ?? "");
      if (img) map.addImage(id, img, { pixelRatio: 2 });
    }
    (map.getSource("pins") as GeoJSONSource | undefined)?.setData(toGeo(pins.filter((p) => CLUSTERED.has(p.kind)), selectedId));
    (map.getSource("dots") as GeoJSONSource | undefined)?.setData(toGeo(pins.filter((p) => !CLUSTERED.has(p.kind)), selectedId));
    const sig = pins.map((p) => p.id).sort().join(",");
    if (fitPins && pins.length > 1 && fitted.current !== sig) {
      fitted.current = sig;
      const b = new maplibregl.LngLatBounds();
      for (const p of pins) b.extend([p.lng, p.lat]);
      map.fitBounds(b, { padding: 56, maxZoom: 14, duration: 0 });
    }
  }, [pins, selectedId, ready, fitPins]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || fitPins) return;
    map.easeTo({ center: [center.lng, center.lat], duration: 220 });
  }, [center.lat, center.lng, ready, fitPins]);

  return <div ref={ref} role="application" aria-label={ariaLabel} className={className} dir="ltr" data-testid="play-map" data-ready={ready ? "1" : "0"} />;
}
