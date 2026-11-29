import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MlMap, StyleSpecification } from "maplibre-gl";

type FeatureCollection = { type: "FeatureCollection"; features: { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: Record<string, unknown> }[] };
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { colors } from "@pw/design-tokens";
import { hash32 } from "@pw/ui";

/** OpenFreeMap positron (VERIFIED: HTTP 200, MapLibre style v8) recoloured to Floodlight tokens at runtime. */
export const MAP_STYLE_URL: string = (import.meta.env.VITE_MAP_STYLE_URL as string | undefined) ?? "https://tiles.openfreemap.org/styles/positron";
// MapLibre 6 loads its tile worker from a separate module; Vite pre-bundling breaks the default relative URL.
if (typeof window !== "undefined" && typeof Worker !== "undefined") maplibregl.setWorkerUrl(workerUrl);

export const OSM_ATTRIBUTION = "© OpenStreetMap contributors · OpenFreeMap";

type Layer = StyleSpecification["layers"][number];

/** Pure: maps every paint colour of a light basemap onto the dark Floodlight palette (no gradients, quiet labels). */
export function floodlightStyle(style: StyleSpecification): StyleSpecification {
  const pick = (id: string, type: string): Record<string, unknown> => {
    if (type === "background") return { "background-color": colors["bg-0"] };
    if (/water/.test(id) && type === "fill") return { "fill-color": "#0C1518" };
    if (/waterway/.test(id) && type === "line") return { "line-color": "#0F1B1F" };
    if (/park|wood|glacier|ice_shelf/.test(id) && type === "fill") return { "fill-color": "#0D130F" };
    if (/building/.test(id) && type === "fill") return { "fill-color": colors["bg-1"], "fill-outline-color": colors["bg-2"] };
    if (/residential|aeroway-area|pier/.test(id) && type === "fill") return { "fill-color": colors["bg-1"] };
    if (/boundary/.test(id)) return { "line-color": "#34413A" };
    if (/rail/.test(id)) return { "line-color": "#1A221C" };
    if (/motorway|major/.test(id) && type === "line") return { "line-color": /casing/.test(id) ? colors["bg-1"] : "#26302A" };
    if (type === "line") return { "line-color": /casing/.test(id) ? colors["bg-1"] : colors["bg-2"] };
    if (type === "fill") return { "fill-color": colors["bg-1"] };
    return {};
  };
  // light sprite shields clash with the dark palette; road names remain
  const layers = style.layers.filter((l) => !/shield/.test(l.id)).map((l): Layer => {
    const paint = { ...((l as { paint?: Record<string, unknown> }).paint ?? {}), ...pick(l.id, l.type) };
    if (l.type === "symbol") {
      const major = /city|country|state|town/.test(l.id);
      Object.assign(paint, { "text-color": major ? colors["text-md"] : colors["text-lo"], "text-halo-color": colors["bg-0"], "text-halo-width": 1 });
      // Latin labels only (no RTL shaping plugin is loaded — see DECISIONS P-map)
      const layout = { ...((l as { layout?: Record<string, unknown> }).layout ?? {}) };
      if (layout["text-field"] && !/shield/.test(l.id)) layout["text-field"] = ["coalesce", ["get", "name:latin"], ["get", "name_en"], ["get", "name"]];
      return { ...l, paint, layout } as Layer;
    }
    return { ...l, paint } as Layer;
  });
  return { ...style, layers };
}

let styleCache: Promise<StyleSpecification> | null = null;
const FALLBACK_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": colors["bg-0"] } }] };
function loadStyle(): Promise<StyleSpecification> {
  styleCache ??= fetch(MAP_STYLE_URL)
    .then((r) => (r.ok ? (r.json() as Promise<StyleSpecification>) : Promise.reject(new Error(String(r.status)))))
    .then(floodlightStyle)
    .catch(() => {
      styleCache = null;
      return FALLBACK_STYLE;
    });
  return styleCache;
}

const PALETTE = [colors["turf"], colors["info"], colors["graph-league"], colors["goal"], colors["warn"], colors["text-md"]];
const SHIELD = "M16 1 L29 5 V15 C29 23 23 28.5 16 31 C9 28.5 3 23 3 15 V5 Z";

/** Canvas twin of `GeneratedCrest` (same seed → same colours/pattern) for map symbol images. */
export function crestImage(seed: number, code: string, px = 64): ImageData | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const h = seed >>> 0;
  const a = PALETTE[h % PALETTE.length]!;
  const b = PALETTE[(Math.floor(h / 7) + 1) % PALETTE.length]!;
  ctx.scale(px / 32, px / 32);
  const shield = new Path2D(SHIELD);
  ctx.save();
  ctx.clip(shield);
  ctx.fillStyle = colors["bg-2"];
  ctx.fillRect(0, 0, 32, 32);
  ctx.globalAlpha = h % 3 === 2 ? 0.25 : 0.85;
  ctx.fillStyle = a;
  if (h % 3 === 0) ctx.fillRect(16, 0, 16, 32);
  else if (h % 3 === 1) ctx.fillRect(0, 11, 32, 8);
  else ctx.fillRect(0, 0, 32, 32);
  ctx.restore();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = b;
  ctx.lineWidth = 1.5;
  ctx.stroke(shield);
  ctx.fillStyle = colors["text-hi"];
  ctx.font = `600 ${code.length > 3 ? 7.5 : 9}px "Barlow Condensed", sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(code.toUpperCase().slice(0, 4), 16, 19.5);
  return ctx.getImageData(0, 0, px, px);
}

export type MapPin = {
  id: string;
  lat: number;
  lng: number;
  kind: "team" | "pitch" | "home" | "demand";
  crestSeed?: number;
  code?: string;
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
};

const toGeo = (pins: MapPin[], selectedId?: string | null): FeatureCollection => ({
  type: "FeatureCollection",
  features: pins.map((p) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [p.lng, p.lat] },
    properties: { id: p.id, kind: p.kind, img: p.kind === "team" ? `crest-${p.crestSeed ?? hash32(p.id)}-${p.code ?? ""}` : "", selected: p.id === selectedId ? 1 : 0, weight: p.weight ?? 1, muted: p.muted ? 1 : 0 },
  })),
});

/**
 * MapLibre map with Floodlight-recoloured OpenFreeMap tiles. Team pins are generated crests (clustered),
 * pitches are turf dots, demand points are amber-free warn circles. Attribution is always visible.
 */
export function PlayMap({ center, zoom = 12, pins, selectedId, onPinClick, onMapClick, className, ariaLabel, fitPins }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const handlers = useRef({ onPinClick, onMapClick });
  handlers.current = { onPinClick, onMapClick };

  useEffect(() => {
    let cancelled = false;
    let map: MlMap | null = null;
    void loadStyle().then((style) => {
      if (cancelled || !ref.current) return;
      const m = new maplibregl.Map({
        container: ref.current,
        style,
        center: [center.lng, center.lat],
        zoom,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
      map = m;
      m.addControl(new maplibregl.AttributionControl({ compact: false, customAttribution: OSM_ATTRIBUTION }), "bottom-right");
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      m.touchZoomRotate.disableRotation();
      mapRef.current = m;
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__pwMap = m; // debugging aid in dev only
      map.on("load", () => {
        if (!map) return;
        map.addSource("pins", { type: "geojson", data: toGeo([]), cluster: true, clusterRadius: 36, clusterMaxZoom: 13 });
        map.addSource("dots", { type: "geojson", data: toGeo([]) });
        map.addLayer({ id: "demand", type: "circle", source: "dots", filter: ["==", ["get", "kind"], "demand"], paint: { "circle-color": colors["warn"], "circle-opacity": 0.35, "circle-radius": ["interpolate", ["linear"], ["get", "weight"], 1, 4, 10, 12], "circle-stroke-width": 0 } });
        map.addLayer({ id: "pitch", type: "circle", source: "dots", filter: ["==", ["get", "kind"], "pitch"], paint: { "circle-color": ["case", ["==", ["get", "muted"], 1], colors["text-lo"], colors["turf"]], "circle-radius": ["case", ["==", ["get", "selected"], 1], 9, 6], "circle-stroke-color": colors["bg-0"], "circle-stroke-width": 2 } });
        map.addLayer({ id: "home", type: "circle", source: "dots", filter: ["==", ["get", "kind"], "home"], paint: { "circle-color": colors["bg-0"], "circle-radius": 7, "circle-stroke-color": colors["info"], "circle-stroke-width": 2 } });
        map.addLayer({ id: "cluster", type: "circle", source: "pins", filter: ["has", "point_count"], paint: { "circle-color": colors["bg-2"], "circle-stroke-color": colors["turf"], "circle-stroke-width": 1, "circle-radius": ["step", ["get", "point_count"], 14, 5, 18, 10, 22] } });
        map.addLayer({ id: "cluster-count", type: "symbol", source: "pins", filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true }, paint: { "text-color": colors["text-hi"] } });
        map.addLayer({ id: "crest", type: "symbol", source: "pins", filter: ["!", ["has", "point_count"]], layout: { "icon-image": ["get", "img"], "icon-size": ["case", ["==", ["get", "selected"], 1], 0.72, 0.5], "icon-allow-overlap": true, "icon-anchor": "bottom" } });
        map.on("styleimagemissing", (e) => {
          const m = /^crest-(\d+)-(.*)$/.exec(e.id);
          if (!m || !map || map.hasImage(e.id)) return;
          const img = crestImage(Number(m[1]), m[2] ?? "");
          if (img) map.addImage(e.id, img, { pixelRatio: 1 });
        });
        for (const layer of ["crest", "pitch"]) {
          map.on("click", layer, (e) => {
            const id = e.features?.[0]?.properties?.id as string | undefined;
            if (id) handlers.current.onPinClick?.(id);
          });
          map.on("mouseenter", layer, () => map && (map.getCanvas().style.cursor = "pointer"));
          map.on("mouseleave", layer, () => map && (map.getCanvas().style.cursor = ""));
        }
        map.on("click", "cluster", async (e) => {
          const f = e.features?.[0];
          if (!f || !map) return;
          const src = map.getSource("pins") as GeoJSONSource;
          const z = await src.getClusterExpansionZoom(f.properties?.cluster_id as number);
          map.easeTo({ center: (f.geometry as unknown as { coordinates: [number, number] }).coordinates, zoom: z, duration: 200 });
        });
        map.on("click", (e) => {
          const hits = map?.queryRenderedFeatures(e.point, { layers: ["crest", "pitch", "cluster"] }) ?? [];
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
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const teams = pins.filter((p) => p.kind === "team");
    for (const p of teams) {
      const seed = p.crestSeed ?? hash32(p.id);
      const id = `crest-${seed}-${p.code ?? ""}`;
      if (map.hasImage(id)) continue;
      const img = crestImage(seed, p.code ?? "");
      if (img) map.addImage(id, img, { pixelRatio: 1 });
    }
    (map.getSource("pins") as GeoJSONSource | undefined)?.setData(toGeo(teams, selectedId));
    (map.getSource("dots") as GeoJSONSource | undefined)?.setData(toGeo(pins.filter((p) => p.kind !== "team"), selectedId));
    if (fitPins && pins.length > 1) {
      const b = new maplibregl.LngLatBounds();
      for (const p of pins) b.extend([p.lng, p.lat]);
      map.fitBounds(b, { padding: 48, maxZoom: 14, duration: 0 });
    }
  }, [pins, selectedId, ready, fitPins]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || fitPins) return;
    map.easeTo({ center: [center.lng, center.lat], duration: 200 });
  }, [center.lat, center.lng, ready, fitPins]);

  return <div ref={ref} role="application" aria-label={ariaLabel} className={className} dir="ltr" data-testid="play-map" />;
}
