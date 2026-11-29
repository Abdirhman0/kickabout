import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MlMap, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { floodlightStyle, MAP_STYLE_URL, OSM_ATTRIBUTION } from "../play/map.tsx";

export type LatLng = { lat: number; lng: number };

let light: Promise<StyleSpecification | string> | null = null;
const lightStyle = () =>
  (light ??= fetch(MAP_STYLE_URL)
    .then((r) => (r.ok ? (r.json() as Promise<StyleSpecification>) : Promise.reject(new Error(String(r.status)))))
    .catch(() => {
      light = null;
      return { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#E6E1D4" } }] } as StyleSpecification;
    }));

const isDark = () => {
  const forced = document.documentElement.getAttribute("data-theme");
  return forced ? forced === "dark" : window.matchMedia?.("(prefers-color-scheme: dark)").matches;
};

function pinEl(): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.innerHTML =
    '<svg width="40" height="48" viewBox="0 0 40 48"><path d="M20 47s15-14.6 15-27A15 15 0 0 0 5 20c0 12.4 15 27 15 27Z" fill="#0F5B3A" stroke="#F5F2EA" stroke-width="2"/><circle cx="20" cy="20" r="6" fill="#E4572E"/></svg>';
  return el;
}

/**
 * Map pin picker (MapLibre, lazy chunk). Click/tap places the pin; the parent rounds the point to an area.
 * Keyboard users use the quick-area buttons or "use my location" next to it (map stays optional).
 */
export function MapPinPicker({ value, onChange, label, className }: { value: LatLng | null; onChange: (p: LatLng) => void; label: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const cb = useRef(onChange);
  cb.current = onChange;

  useEffect(() => {
    let disposed = false;
    void lightStyle().then((s) => {
      if (disposed || !box.current) return;
      const style = isDark() && typeof s !== "string" ? floodlightStyle(s) : s;
      const m = new maplibregl.Map({
        container: box.current,
        style,
        center: value ? [value.lng, value.lat] : [48.03, 29.33],
        zoom: value ? 12 : 10,
        attributionControl: { compact: true, customAttribution: OSM_ATTRIBUTION },
        dragRotate: false,
        pitchWithRotate: false,
      });
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      m.on("click", (e) => cb.current({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
      map.current = m;
    });
    return () => {
      disposed = true;
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!value) return;
    const apply = (mm: MlMap) => {
      if (!marker.current) marker.current = new maplibregl.Marker({ element: pinEl(), anchor: "bottom" }).setLngLat([value.lng, value.lat]).addTo(mm);
      else marker.current.setLngLat([value.lng, value.lat]);
      const c = mm.getCenter();
      if (Math.abs(c.lat - value.lat) > 0.02 || Math.abs(c.lng - value.lng) > 0.02) mm.flyTo({ center: [value.lng, value.lat], zoom: Math.max(mm.getZoom(), 12), duration: 800 });
    };
    if (m) apply(m);
    else {
      const id = setInterval(() => map.current && (clearInterval(id), apply(map.current)), 100);
      return () => clearInterval(id);
    }
  }, [value]);

  return <div ref={box} role="application" aria-label={label} className={className} data-testid="map-pin-picker" />;
}

export default MapPinPicker;
