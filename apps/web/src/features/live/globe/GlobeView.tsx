import "./cesiumBase.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BillboardCollection,
  buildModuleUrl,
  Cartesian2,
  Cartesian3,
  Color,
  Credit,
  defined,
  Ellipsoid,
  EllipsoidalOccluder,
  ImageryLayer,
  Ion,
  Math as CMath,
  NearFarScalar,
  PointPrimitiveCollection,
  SceneTransforms,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  TileMapServiceImageryProvider,
  UrlTemplateImageryProvider,
  Viewer,
  type Billboard,
  type PointPrimitive,
} from "cesium";
import { MapPin } from "@phosphor-icons/react";
import "cesium/Build/Cesium/Widgets/widgets.css";
import type { FixtureSummary } from "@pw/contracts";
import { clockLabel, cx, LiveDot, ReplayBadge, TeamCrest } from "@pw/ui";
import { token } from "../../matches/theme.ts";
import "../live.css";
import { usePaletteTargets } from "../../../lib/stores.ts";
import { markerState, type MarkerState } from "../liveState.ts";
import { useLive } from "../store.ts";
import {
  clusterByCountry,
  declutter,
  flyToTarget,
  glowAt,
  lodForHeight,
  MAX_OVERLAYS,
  prioritize,
  type Cluster,
  type Lod,
} from "./lod.ts";
import { StadiumManager } from "./stadiums.ts";
import { countryName, CountryLayer, type Country } from "./countries.ts";

// read-only globe stats for e2e/ops: dev builds, e2e builds and the showcase build (operator tools on)
const DEBUG = import.meta.env.DEV || import.meta.env.VITE_E2E === "true" || import.meta.env.VITE_DEV_TOOLS === "true";
const ION_TOKEN = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined) ?? "";
/**
 * Sharper relief above the bundled NaturalEarthII (about zoom 2): Esri "World Hillshade (Dark)" raster tiles, no key and
 * no baked-in labels (our own localized Natural Earth labels/borders sit on top; CARTO now answers "API key required",
 * Esri Dark Gray Base duplicates English labels). Blended over NaturalEarthII so land/water colours stay.
 * VITE_GLOBE_TILES_URL=none -> offline NaturalEarthII only; any {z}/{y}/{x} template can be configured. Terms: DECISIONS.
 */
const TILES_URL =
  (import.meta.env.VITE_GLOBE_TILES_URL as string | undefined) ||
  "https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade_Dark/MapServer/tile/{z}/{y}/{x}";
/** Light theme: the same Esri hillshade in its light variant (paper look). */
const TILES_URL_LIGHT =
  (import.meta.env.VITE_GLOBE_TILES_URL_LIGHT as string | undefined) ||
  "https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}";
const TILES_CREDIT =
  (import.meta.env.VITE_GLOBE_TILES_CREDIT as string | undefined) ||
  "Hillshade: Esri, USGS, NGA, NASA, CGIAR, GEBCO, N Robinson, NCEAS, NLS, OS, NMA, Geodatastyrelsen and the GIS User Community";

/** Demo cities for the quick-jump chips. */
export const QUICK_JUMPS = [
  { key: "london", iso: "GB", lat: 51.507, lng: -0.128 },
  { key: "ankara", iso: "TR", lat: 39.933, lng: 32.86 },
  { key: "istanbul", iso: "TR", lat: 41.008, lng: 28.978 },
  { key: "kuwaitCity", iso: "KW", lat: 29.376, lng: 47.977 },
] as const;
/** Startup spin: ~0.6 deg/s eastward for 40 s (Europe -> Turkey -> Gulf stay in view), then it settles. */
const SPIN_DEG_PER_S = 0.6;
const SPIN_MS = 40_000;

/** Marker colours from the theme tokens (read when the viewer is created; the page re-creates it on theme change). */
let COLOR: Record<MarkerState, Color> = { live: Color.RED, upcoming: Color.GRAY, finished: Color.GRAY };
let GOAL = Color.ORANGE;
let OUTLINE = Color.WHITE;
let FOLLOWED_OUTLINE = Color.BLACK;
function readPalette() {
  const c = (n: string, f: string) => Color.fromCssColorString(token(n, f));
  COLOR = { live: c("live", "#CF2238"), upcoming: c("brand", "#0F5B3A"), finished: c("ink-muted", "#5D6166").withAlpha(0.55) };
  GOAL = c("warning-fill", "#C98A12");
  OUTLINE = c("surface", "#FFFFFF");
  FOLLOWED_OUTLINE = c("action", "#C94A22");
}
const MARKER_HEIGHT = 200;

/** Radial halo texture, generated once (§11.2). */
let haloCanvas: HTMLCanvasElement | null = null;
function haloTexture(): HTMLCanvasElement {
  if (haloCanvas) return haloCanvas;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return (haloCanvas = c);
}

type Slot = { key: string; kind: "cluster" | "mini" | "card"; id: string };

export type GlobeDebug = {
  dots: number;
  points: number;
  clusters: number;
  overlays: number;
  lod: Lod;
  height: number;
  glowsStarted: number;
  lastGlow: { fixtureId: string; at: number } | null;
  glowLog: { fixtureId: string; at: number }[];
  stadiumModels: number;
  /** rendered frames (postRender count) — FPS measurement */
  frames: number;
  flyToFixture: (id: string) => void;
  setView: (lat: number, lng: number, height: number) => void;
  addSynthetic: (n: number) => number;
  clearSynthetic: () => void;
};

declare global {
  interface Window {
    __pwGlobe?: GlobeDebug;
  }
}

const reducedMotion = () =>
  typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 3D globe (§11.2): Cesium used directly (no resium). Fixture markers in a PointPrimitiveCollection, goal glow with a
 * halo BillboardCollection, LOD by camera height, pooled DOM overlays (max 40) positioned every frame, fly-to + drawer.
 */
export default function GlobeView({
  fixtures,
  followed,
  onOpen,
  onFatal,
  theme = "light",
}: {
  theme?: "light" | "dark";
  fixtures: FixtureSummary[];
  followed: Set<string>;
  onOpen: (id: string) => void;
  /** WebGL context lost / repeated render errors -> the page falls back to the list (never a dead page). */
  onFatal?: (reason: string) => void;
}) {
  const { t, i18n } = useTranslation("live");
  const host = useRef<HTMLDivElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const overlayEls = useRef(new Map<string, HTMLElement>());
  const data = useRef({ fixtures: new Map<string, FixtureSummary>(), followed, onOpen });
  const api = useRef<{
    sync: () => void;
    flyTo: (id: string) => void;
    jump: (lat: number, lng: number, h: number) => void;
    countries: CountryLayer;
  } | null>(null);
  const fatal = useRef(onFatal);
  fatal.current = onFatal;
  const [country, setCountry] = useState<Country | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [clusters, setClusters] = useState<Map<string, Cluster>>(new Map());
  const [ready, setReady] = useState(false);

  const fixtureMap = useMemo(() => new Map(fixtures.map((f) => [f.id, f])), [fixtures]);
  data.current.fixtures = fixtureMap;
  data.current.followed = followed;
  data.current.onOpen = onOpen;

  // ── viewer lifecycle ──────────────────────────────────────────────────────
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    if (ION_TOKEN) Ion.defaultAccessToken = ION_TOKEN;
    readPalette();
    const dark = theme === "dark";
    const viewer = new Viewer(el, {
      baseLayer: ImageryLayer.fromProviderAsync(
        TileMapServiceImageryProvider.fromUrl(buildModuleUrl("Assets/Textures/NaturalEarthII")),
        dark ? { brightness: 0.35, saturation: 0.2, contrast: 1.1 } : { brightness: 1.08, saturation: 0.45, contrast: 0.92, gamma: 1.1 },
      ),
      animation: false,
      baseLayerPicker: false,
      fullscreenButton: false,
      vrButton: false,
      geocoder: false,
      homeButton: false,
      infoBox: false,
      sceneModePicker: false,
      selectionIndicator: false,
      timeline: false,
      navigationHelpButton: false,
      navigationInstructionsInitiallyVisible: false,
      scene3DOnly: true,
      creditContainer: credits.current ?? undefined,
      msaaSamples: 4,
      showRenderLoopErrors: false,
      // render on change (camera move/inertia, tiles, data); spin, glows, flights and model loads request every frame
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
    });
    viewer.resolutionScale = Math.min(2, window.devicePixelRatio || 1);
    viewer.scene.postProcessStages.fxaa.enabled = true;
    if (TILES_URL !== "none") {
      const relief = viewer.imageryLayers.addImageryProvider(
        new UrlTemplateImageryProvider({
          url: dark ? TILES_URL : TILES_URL_LIGHT,
          maximumLevel: 13,
          credit: new Credit(TILES_CREDIT, false),
        }),
      );
      relief.alpha = dark ? 0.55 : 0.3;
      relief.brightness = dark ? 0.6 : 1.1;
    }
    const scene = viewer.scene;
    const bg = Color.fromCssColorString(token("bg", dark ? "#121413" : "#F5F2EA"));
    scene.backgroundColor = bg;
    scene.globe.baseColor = bg;
    scene.globe.enableLighting = false; // night side not simulated
    scene.globe.showGroundAtmosphere = true;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = true;
    scene.fog.enabled = true;
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.screenSpaceCameraController.minimumZoomDistance = 300;
    scene.screenSpaceCameraController.maximumZoomDistance = 30_000_000;
    // smooth camera inertia
    scene.screenSpaceCameraController.inertiaSpin = 0.93;
    scene.screenSpaceCameraController.inertiaTranslate = 0.92;
    scene.screenSpaceCameraController.inertiaZoom = 0.85;
    viewer.camera.setView({ destination: Cartesian3.fromDegrees(4, 42, 6_000_000) });

    const countries = new CountryLayer(scene);
    void countries.load(document.documentElement.lang || "en");

    // slow spin at startup; any interaction (or a programmatic flight) stops it
    let spinning = !reducedMotion();
    const stopSpin = () => {
      spinning = false;
    };
    const spinStart = performance.now();
    let spinLast = spinStart;
    const spin = (now: number) => {
      if (!spinning || viewer.isDestroyed() || now - spinStart > SPIN_MS) return;
      viewer.camera.rotate(
        Cartesian3.UNIT_Z,
        -CMath.toRadians((SPIN_DEG_PER_S * Math.max(0, now - spinLast)) / 1000),
      );
      spinLast = now;
      scene.requestRender();
      requestAnimationFrame(spin);
    };
    requestAnimationFrame(spin);
    const canvas = scene.canvas;
    const INPUTS = ["pointerdown", "wheel", "touchstart", "keydown"] as const;
    for (const ev of INPUTS) canvas.addEventListener(ev, stopSpin, { passive: true });

    // robustness: context loss / render errors -> fall back to the list instead of a dead page
    const onLost = (e: Event) => {
      e.preventDefault();
      fatal.current?.("contextLost");
    };
    canvas.addEventListener("webglcontextlost", onLost);
    let renderErrors = 0;
    const offRenderError = scene.renderError.addEventListener((_s: unknown, err: unknown) => {
      console.error("globe render error", err);
      if (++renderErrors > 2) {
        fatal.current?.("renderError");
        return;
      }
      viewer.useDefaultRenderLoop = true; // Cesium stops its loop after an error -> restart (twice at most)
      scene.requestRender();
    });

    const points = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const clusterPoints = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const synthetic = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const halos = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection;
    const stadiums = new StadiumManager(scene);
    const byId = new Map<string, { p: PointPrimitive; pos: Cartesian3; state: MarkerState }>();
    const clusterById = new Map<string, { p: PointPrimitive; pos: Cartesian3; c: Cluster }>();
    const glowing = new Map<string, { start: number; halo: Billboard }>();
    const debug: GlobeDebug = {
      dots: 0,
      points: 0,
      clusters: 0,
      overlays: 0,
      lod: "dots",
      height: 0,
      glowsStarted: 0,
      lastGlow: null,
      glowLog: [],
      stadiumModels: 0,
      frames: 0,
      flyToFixture: (id) => flyTo(id),
      setView: (lat, lng, height) => {
        stopSpin();
        viewer.camera.setView({ destination: Cartesian3.fromDegrees(lng, lat, height) });
        scene.requestRender();
      },
      addSynthetic: (n) => {
        // FPS measurement helper (dev/test builds only): extra markers spread deterministically over the land masses
        for (let i = 0; i < n; i++) {
          const lat = -40 + ((i * 37) % 100);
          const lng = -120 + ((i * 53) % 260);
          synthetic.add({
            position: Cartesian3.fromDegrees(lng, lat, MARKER_HEIGHT),
            pixelSize: 10,
            color: COLOR.live,
            outlineColor: OUTLINE,
            outlineWidth: 1,
          });
        }
        scene.requestRender();
        return byId.size + synthetic.length;
      },
      clearSynthetic: () => synthetic.removeAll(),
    };
    if (DEBUG) window.__pwGlobe = debug;

    let lastClusterKey = "";
    const sync = () => {
      const seen = new Set<string>();
      for (const f of data.current.fixtures.values()) {
        if (!f.geo) continue;
        seen.add(f.id);
        const state = markerState(f);
        const cur = byId.get(f.id);
        const pos = Cartesian3.fromDegrees(f.geo.lng, f.geo.lat, MARKER_HEIGHT);
        if (!cur) {
          const p = points.add({
            id: f.id,
            position: pos,
            pixelSize: 10,
            color: COLOR[state],
            outlineColor: OUTLINE,
            outlineWidth: 1,
          });
          byId.set(f.id, { p, pos, state });
        } else {
          if (!Cartesian3.equals(cur.pos, pos)) {
            cur.p.position = pos;
            cur.pos = pos;
          }
          cur.state = state;
          if (!glowing.has(f.id)) cur.p.color = COLOR[state];
        }
        const m = byId.get(f.id)!;
        const fol = data.current.followed.has(f.id);
        m.p.outlineColor = fol ? FOLLOWED_OUTLINE : OUTLINE;
        m.p.outlineWidth = fol ? 2 : 1;
      }
      for (const [id, m] of byId)
        if (!seen.has(id)) {
          points.remove(m.p);
          byId.delete(id);
        }
      // country clusters
      const cl = clusterByCountry(
        [...data.current.fixtures.values()]
          .filter((f) => f.geo)
          .map((f) => ({
            id: f.id,
            iso2: f.league.countryIso2,
            lat: f.geo!.lat,
            lng: f.geo!.lng,
            live: markerState(f) === "live",
          })),
      );
      countries.setActive(new Set(cl.map((c) => c.key)));
      const key = cl
        .map((c) => `${c.key}:${c.total}:${c.live}:${c.lat.toFixed(2)}:${c.lng.toFixed(2)}`)
        .join("|");
      if (key !== lastClusterKey) {
        lastClusterKey = key;
        clusterPoints.removeAll();
        clusterById.clear();
        for (const c of cl) {
          const pos = Cartesian3.fromDegrees(c.lng, c.lat, MARKER_HEIGHT);
          const p = clusterPoints.add({
            id: `cluster:${c.key}`,
            position: pos,
            pixelSize: 14,
            color: c.live ? COLOR.live : COLOR.finished,
            outlineColor: OUTLINE,
            outlineWidth: 1,
            scaleByDistance: new NearFarScalar(8e6, 1, 3e7, 0.8),
          });
          clusterById.set(c.key, { p, pos, c });
        }
        setClusters(new Map(cl.map((c) => [c.key, c])));
      }
    };

    const startGlow = (fixtureId: string) => {
      const m = byId.get(fixtureId);
      if (!m) return;
      const prev = glowing.get(fixtureId);
      if (prev) halos.remove(prev.halo);
      const halo = halos.add({
        position: m.pos,
        image: haloTexture(),
        color: GOAL.withAlpha(0),
        width: 96,
        height: 96,
      });
      glowing.set(fixtureId, { start: performance.now(), halo });
      scene.requestRender();
      debug.glowsStarted++;
      debug.lastGlow = { fixtureId, at: Date.now() };
      debug.glowLog = [...debug.glowLog.slice(-199), debug.lastGlow];
    };

    const flyTo = (id: string) => {
      const f = data.current.fixtures.get(id);
      if (!f?.geo) {
        data.current.onOpen(id);
        return;
      }
      stopSpin();
      const tgt = flyToTarget(f.geo.lat, f.geo.lng);
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(tgt.lng, tgt.lat, tgt.height),
        orientation: { heading: 0, pitch: CMath.toRadians(-35), roll: 0 },
        duration: reducedMotion() ? 0 : 2.2,
        complete: () => data.current.onOpen(id),
      });
    };
    const syncAndRender = () => {
      sync();
      scene.requestRender();
    };
    const jump = (lat: number, lng: number, h: number) => {
      stopSpin();
      const tgt = flyToTarget(lat, lng, h, -60);
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(tgt.lng, tgt.lat, tgt.height),
        orientation: { heading: 0, pitch: CMath.toRadians(-60), roll: 0 },
        duration: reducedMotion() ? 0 : 2.2,
      });
    };
    api.current = { sync: syncAndRender, flyTo, jump, countries };
    usePaletteTargets.getState().set({ flyToFixture: flyTo });

    // goal glows from the live store
    let lastGoals = useLive.getState().goals;
    const unsubGoals = useLive.subscribe((s) => {
      if (s.goals === lastGoals) return;
      for (const [id, at] of Object.entries(s.goals)) if (lastGoals[id] !== at) startGlow(id);
      lastGoals = s.goals;
    });

    // clicks on markers: fixture dot → fly-to + drawer; cluster → zoom into the country
    const handler = new ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((e: { position: Cartesian2 }) => {
      const picked = scene.pick(e.position) as { id?: unknown } | undefined;
      const id = defined(picked) && typeof picked.id === "string" ? picked.id : null;
      if (!id) return;
      if (id.startsWith("country:")) {
        const c = countries.get(id.slice(8));
        if (c) {
          countries.select(c.iso2 || c.en);
          setCountry(c);
          jump(
            c.ly,
            c.lx,
            Math.max(400_000, Math.min(2_500_000, 1_200_000 / 2 ** Math.max(0, 5 - c.minLabel))),
          );
        }
      } else if (id.startsWith("cluster:")) {
        const c = clusterById.get(id.slice(8));
        if (c)
          viewer.camera.flyTo({
            destination: Cartesian3.fromDegrees(c.c.lng, c.c.lat, 3_000_000),
            duration: reducedMotion() ? 0 : 1.2,
          });
      } else flyTo(id);
    }, ScreenSpaceEventType.LEFT_CLICK);

    // ── per-frame: LOD, occlusion, glows, overlay pool positions ─────────────
    let lastSlotKey = "";
    let frames = 0;
    const scratch = new Cartesian2();
    const onFrame = () => {
      frames++;
      const camera = viewer.camera;
      const height = camera.positionCartographic.height;
      const lod = lodForHeight(height);
      const occluder = new EllipsoidalOccluder(Ellipsoid.WGS84, camera.positionWC);
      const canvas = scene.canvas;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const now = performance.now();
      const reduced = reducedMotion();
      const showFixtures = lod !== "cluster";
      let dots = 0;
      const candidates: { id: string; x: number; y: number; followed: boolean; live: boolean }[] = [];
      for (const [id, m] of byId) {
        const visible = showFixtures && occluder.isPointVisible(m.pos);
        m.p.show = visible;
        if (!visible) continue;
        dots++;
        if (lod === "dots") continue;
        const win = SceneTransforms.worldToWindowCoordinates(scene, m.pos, scratch);
        if (!win || win.x < -40 || win.y < -40 || win.x > w + 40 || win.y > h + 40) continue;
        candidates.push({
          id,
          x: win.x,
          y: win.y,
          followed: data.current.followed.has(id),
          live: m.state === "live",
        });
      }
      for (const { p, pos } of clusterById.values()) p.show = !showFixtures && occluder.isPointVisible(pos);

      // glows
      for (const [id, g] of glowing) {
        const m = byId.get(id);
        const s = glowAt(now - g.start, reduced);
        if (!m || !s.active) {
          if (m) {
            m.p.pixelSize = 10;
            m.p.color = COLOR[m.state];
          }
          halos.remove(g.halo);
          glowing.delete(id);
          continue;
        }
        m.p.pixelSize = s.size;
        m.p.color = GOAL;
        g.halo.show = m.p.show;
        g.halo.color = GOAL.withAlpha(s.halo);
        g.halo.width = g.halo.height = s.size * 3;
      }

      // overlay pool
      let next: { slot: Slot; x: number; y: number }[] = [];
      if (lod === "cluster") {
        for (const { pos, c } of clusterById.values()) {
          if (!occluder.isPointVisible(pos)) continue;
          const win = SceneTransforms.worldToWindowCoordinates(scene, pos, scratch);
          if (!win) continue;
          next.push({ slot: { key: `c:${c.key}`, kind: "cluster", id: c.key }, x: win.x, y: win.y });
        }
      } else if (lod !== "dots") {
        const kind = lod === "mini" ? "mini" : "card";
        next = declutter(
          prioritize(candidates, w / 2, h / 2, Infinity),
          kind === "mini" ? 120 : 210,
          kind === "mini" ? 20 : 64,
        )
          .slice(0, MAX_OVERLAYS)
          .map((c) => ({ slot: { key: `${kind}:${c.id}`, kind, id: c.id }, x: c.x, y: c.y }));
      }
      const slotKey = next.map((n) => n.slot.key).join(",");
      if (slotKey !== lastSlotKey) {
        lastSlotKey = slotKey;
        setSlots(next.map((n) => n.slot));
      }
      for (const n of next) {
        const el = overlayEls.current.get(n.slot.key);
        if (!el) continue;
        el.style.transform = `translate3d(${Math.round(n.x)}px, ${Math.round(n.y)}px, 0)`;
        el.style.visibility = "visible";
      }

      // stadium models at venues (< 20 km)
      if (lod === "stadium") {
        const ground = camera.positionCartographic;
        const near = [...data.current.fixtures.values()]
          .filter((f) => f.geo?.precision === "venue")
          .map((f) => ({
            f,
            d: Cartesian3.distance(
              Cartesian3.fromDegrees(f.geo!.lng, f.geo!.lat, 0),
              Cartesian3.fromRadians(ground.longitude, ground.latitude, 0),
            ),
          }))
          .filter((x) => x.d < 50_000)
          .sort((a, b) => a.d - b.d)
          .map(({ f }) => ({
            fixtureId: f.id,
            lat: f.geo!.lat,
            lng: f.geo!.lng,
            modelKey: f.venue?.modelKey ?? null,
            capacity: f.venue?.capacity ?? null,
            color: f.home.primaryColor,
          }));
        stadiums.show(near);
      } else if (frames % 30 === 0) stadiums.hideAll();

      debug.dots = dots;
      debug.points = byId.size + synthetic.length;
      debug.clusters = clusterById.size;
      debug.overlays = next.length;
      debug.lod = lod;
      debug.height = height;
      debug.stadiumModels = stadiums.count;
      debug.frames = frames;
      // keep animating while glows run (request-render mode)
      if (glowing.size || stadiums.busy)
        requestAnimationFrame(() => !viewer.isDestroyed() && scene.requestRender());
    };
    scene.postRender.addEventListener(onFrame);
    sync();
    setReady(true);

    return () => {
      usePaletteTargets.getState().set({ flyToFixture: null });
      spinning = false;
      for (const ev of INPUTS) canvas.removeEventListener(ev, stopSpin);
      canvas.removeEventListener("webglcontextlost", onLost);
      offRenderError();
      countries.destroy();
      if (DEBUG && window.__pwGlobe === debug) delete window.__pwGlobe;
      unsubGoals();
      handler.destroy();
      scene.postRender.removeEventListener(onFrame);
      stadiums.destroy();
      api.current = null;
      try {
        viewer.destroy();
      } catch (e) {
        console.warn("globe teardown", e); // never let a teardown error take the page down
      }
    };
  }, []);

  // ── data → markers ────────────────────────────────────────────────────────
  useEffect(() => {
    api.current?.sync();
  }, [fixtureMap, followed, ready]);

  useEffect(() => {
    void api.current?.countries.setLocale(i18n.language);
  }, [i18n.language, ready]);

  const byId = fixtureMap;
  const countryFixtures = country ? fixtures.filter((f) => f.league.countryIso2 === country.iso2) : [];
  return (
    <div className="absolute inset-0" data-testid="globe" role="region" aria-label={t("globe.region")}>
      <p className="sr-only">{t("globe.summary", { count: fixtures.length, live: fixtures.filter((f) => markerState(f) === "live").length })}</p>
      <div ref={host} className="absolute inset-0" />
      <div className="absolute inset-0 pointer-events-none overflow-hidden" dir="ltr">
        {slots.map((s) => {
          const ref = (el: HTMLElement | null) => {
            if (el) overlayEls.current.set(s.key, el);
            else overlayEls.current.delete(s.key);
          };
          const base = "absolute top-0 start-0 [visibility:hidden] will-change-transform";
          if (s.kind === "cluster") {
            const c = clusters.get(s.id);
            if (!c) return null;
            return (
              <div key={s.key} ref={ref} className={base} data-testid="globe-cluster">
                <span className="-translate-x-1/2 translate-y-2 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-surface border border-line shadow-sm text-sm font-semibold text-ink tabular-nums">
                  {c.key}
                  {c.live > 0 ? (
                    <>
                      <LiveDot />
                      <span className="text-live" aria-label={t("globe.liveCount", { count: c.live })}>
                        {c.live}
                      </span>
                    </>
                  ) : (
                    <span>{c.total}</span>
                  )}
                </span>
              </div>
            );
          }
          const f = byId.get(s.id);
          if (!f) return null;
          const live = markerState(f) === "live";
          if (s.kind === "mini")
            return (
              <div key={s.key} ref={ref} className={base}>
                <button
                  type="button"
                  data-testid="globe-mini"
                  onClick={() => api.current?.flyTo(f.id)}
                  className="pointer-events-auto -translate-x-1/2 translate-y-2.5 inline-flex items-center gap-1.5 h-8 px-2 rounded-full bg-surface border border-line shadow-sm text-sm font-medium text-ink whitespace-nowrap hover:border-line-strong"
                >
                  <TeamCrest name={f.home.name} shortName={f.home.shortName} logoUrl={f.home.logoUrl} size={18} />
                  <span className="font-score font-bold tabular-nums">
                    {f.homeGoals ?? "–"}–{f.awayGoals ?? "–"}
                  </span>
                  <TeamCrest name={f.away.name} shortName={f.away.shortName} logoUrl={f.away.logoUrl} size={18} />
                  <span className={cx("inline-flex items-center gap-1 tabular-nums", live ? "text-live" : "text-ink-muted")}>
                    {live && <LiveDot />}
                    {clockLabel(f, i18n.language)}
                  </span>
                </button>
              </div>
            );
          return (
            <div key={s.key} ref={ref} className={base}>
              <button
                type="button"
                data-testid="globe-card"
                onClick={() => onOpen(f.id)}
                className="pointer-events-auto -translate-x-1/2 translate-y-3 w-[224px] flex flex-col gap-1.5 p-3 rounded-lg bg-surface border border-line shadow-md text-start hover:border-line-strong"
              >
                <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <TeamCrest name={f.home.name} shortName={f.home.shortName} logoUrl={f.home.logoUrl} size={28} />
                  {f.home.shortName}
                  <span className="font-score text-2xl font-bold mx-auto tabular-nums">
                    {f.homeGoals ?? "–"}–{f.awayGoals ?? "–"}
                  </span>
                  {f.away.shortName}
                  <TeamCrest name={f.away.name} shortName={f.away.shortName} logoUrl={f.away.logoUrl} size={28} />
                </span>
                <span className="flex items-center gap-1.5 text-sm tabular-nums">
                  {live && <LiveDot />}
                  <span className={live ? "text-live font-medium" : "text-ink-muted"}>{clockLabel(f, i18n.language)}</span>
                  {f.source !== "live" && <ReplayBadge label={t("common:replay.badge")} className="ms-auto h-5 px-2 text-[11px]" />}
                </span>
                {f.lastEvent && (
                  <span className="text-xs text-ink-muted truncate" dir="auto">
                    {f.lastEvent}
                  </span>
                )}
              </button>
            </div>
          );
        })}
      </div>
      <div
        className="absolute top-3 end-3 z-10 flex flex-wrap justify-end gap-2 max-w-[70%]"
        role="group"
        aria-label={t("globe.jumpTo")}
      >
        {QUICK_JUMPS.map((q) => (
          <button
            key={q.key}
            type="button"
            data-testid={`jump-${q.key}`}
            onClick={() => {
              const c = api.current?.countries.get(q.iso);
              api.current?.countries.select(q.iso);
              setCountry(c ?? null);
              api.current?.jump(q.lat, q.lng, 450_000);
            }}
            className="relative inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-line bg-surface shadow-sm text-sm font-medium text-ink hover:border-line-strong after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']"
          >
            <MapPin size={16} weight="fill" aria-hidden className="text-action" />
            {t(`globe.city.${q.key}`)}
          </button>
        ))}
      </div>
      {country && (
        <div
          className="absolute bottom-3 start-3 z-10 w-[min(300px,calc(100%-24px))] p-4 rounded-lg border border-line bg-surface shadow-md flex flex-col gap-2"
          data-testid="globe-country"
          role="region"
          aria-label={countryName(country, i18n.language)}
        >
          <div className="flex items-center gap-2">
            <span className="text-base font-semibold text-ink" dir="auto">
              {countryName(country, i18n.language)}
            </span>
            <span className="text-sm text-ink-muted">{country.iso2}</span>
            <button
              type="button"
              className="ms-auto -me-2 min-h-11 px-2 text-sm text-ink-muted hover:text-ink"
              onClick={() => {
                setCountry(null);
                api.current?.countries.select(null);
              }}
            >
              {t("common:actions.close")}
            </button>
          </div>
          {countryFixtures.length ? (
            <ul className="flex flex-col gap-1">
              {countryFixtures.slice(0, 8).map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => api.current?.flyTo(f.id)}
                    className="w-full min-h-9 text-start text-sm tabular-nums text-ink hover:text-brand"
                    dir="ltr"
                  >
                    {f.home.shortName} {f.homeGoals ?? "-"}:{f.awayGoals ?? "-"} {f.away.shortName} ·{" "}
                    {clockLabel(f, i18n.language)}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">{t("globe.noMatchesIn")}</p>
          )}
        </div>
      )}
      <div
        ref={credits}
        className="pw-globe-credits absolute bottom-1 end-2 text-[10px] text-ink-muted [&_a]:text-ink-muted"
      />
    </div>
  );
}
