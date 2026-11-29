import "./cesiumBase.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BillboardCollection, buildModuleUrl, Cartesian2, Cartesian3, Color, defined, Ellipsoid, EllipsoidalOccluder, ImageryLayer, Ion,
  Math as CMath, NearFarScalar, PointPrimitiveCollection, SceneTransforms, ScreenSpaceEventHandler, ScreenSpaceEventType,
  TileMapServiceImageryProvider, Viewer, type Billboard, type PointPrimitive,
} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { colors } from "@pw/design-tokens";
import type { FixtureSummary } from "@pw/contracts";
import { clockLabel, Crest, cx, LiveDot } from "@pw/ui";
import { usePaletteTargets } from "../../../lib/stores.ts";
import { markerState, type MarkerState } from "../liveState.ts";
import { useLive } from "../store.ts";
import { clusterByCountry, declutter, flyToTarget, glowAt, lodForHeight, MAX_OVERLAYS, prioritize, type Cluster, type Lod } from "./lod.ts";
import { StadiumManager } from "./stadiums.ts";

const DEBUG = import.meta.env.DEV || import.meta.env.VITE_E2E === "true";
const ION_TOKEN = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined) ?? "";

const COLOR: Record<MarkerState, Color> = {
  live: Color.fromCssColorString(colors["live"]),
  upcoming: Color.fromCssColorString(colors["text-lo"]),
  finished: Color.fromCssColorString(colors["text-md"]).withAlpha(0.4),
};
const GOAL = Color.fromCssColorString(colors["goal"]);
const OUTLINE = Color.fromCssColorString(colors["bg-0"]);
const FOLLOWED_OUTLINE = Color.fromCssColorString(colors["text-hi"]);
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

const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 3D globe (§11.2): Cesium used directly (no resium). Fixture markers in a PointPrimitiveCollection, goal glow with a
 * halo BillboardCollection, LOD by camera height, pooled DOM overlays (max 40) positioned every frame, fly-to + drawer.
 */
export default function GlobeView({
  fixtures,
  followed,
  onOpen,
}: {
  fixtures: FixtureSummary[];
  followed: Set<string>;
  onOpen: (id: string) => void;
}) {
  const { t, i18n } = useTranslation("live");
  const host = useRef<HTMLDivElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const overlayEls = useRef(new Map<string, HTMLElement>());
  const data = useRef({ fixtures: new Map<string, FixtureSummary>(), followed, onOpen });
  const api = useRef<{ sync: () => void; flyTo: (id: string) => void } | null>(null);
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
    const viewer = new Viewer(el, {
      baseLayer: ImageryLayer.fromProviderAsync(TileMapServiceImageryProvider.fromUrl(buildModuleUrl("Assets/Textures/NaturalEarthII")), {
        brightness: 0.35,
        saturation: 0.2,
        contrast: 1.1,
      }),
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
      msaaSamples: 1,
      // render only on change (camera move, tiles, data, glow animation): keeps the main thread free for realtime events
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
    });
    const scene = viewer.scene;
    const bg = Color.fromCssColorString(colors["bg-0"]);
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
    viewer.camera.setView({ destination: Cartesian3.fromDegrees(8, 44, 6_000_000) });

    const points = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const clusterPoints = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const synthetic = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const halos = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection;
    const stadiums = new StadiumManager(scene);
    const byId = new Map<string, { p: PointPrimitive; pos: Cartesian3; state: MarkerState }>();
    const clusterById = new Map<string, { p: PointPrimitive; pos: Cartesian3; c: Cluster }>();
    const glowing = new Map<string, { start: number; halo: Billboard }>();
    const debug: GlobeDebug = {
      dots: 0, points: 0, clusters: 0, overlays: 0, lod: "dots", height: 0, glowsStarted: 0, lastGlow: null, glowLog: [], stadiumModels: 0, frames: 0,
      flyToFixture: (id) => flyTo(id),
      setView: (lat, lng, height) => {
        viewer.camera.setView({ destination: Cartesian3.fromDegrees(lng, lat, height) });
        scene.requestRender();
      },
      addSynthetic: (n) => {
        // FPS measurement helper (dev/test builds only): extra markers spread deterministically over the land masses
        for (let i = 0; i < n; i++) {
          const lat = -40 + ((i * 37) % 100);
          const lng = -120 + ((i * 53) % 260);
          synthetic.add({ position: Cartesian3.fromDegrees(lng, lat, MARKER_HEIGHT), pixelSize: 10, color: COLOR.live, outlineColor: OUTLINE, outlineWidth: 1 });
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
          const p = points.add({ id: f.id, position: pos, pixelSize: 10, color: COLOR[state], outlineColor: OUTLINE, outlineWidth: 1 });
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
        [...data.current.fixtures.values()].filter((f) => f.geo).map((f) => ({ id: f.id, iso2: f.league.countryIso2, lat: f.geo!.lat, lng: f.geo!.lng, live: markerState(f) === "live" })),
      );
      const key = cl.map((c) => `${c.key}:${c.total}:${c.live}:${c.lat.toFixed(2)}:${c.lng.toFixed(2)}`).join("|");
      if (key !== lastClusterKey) {
        lastClusterKey = key;
        clusterPoints.removeAll();
        clusterById.clear();
        for (const c of cl) {
          const pos = Cartesian3.fromDegrees(c.lng, c.lat, MARKER_HEIGHT);
          const p = clusterPoints.add({
            id: `cluster:${c.key}`, position: pos, pixelSize: 14, color: c.live ? COLOR.live : COLOR.finished, outlineColor: OUTLINE, outlineWidth: 1,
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
      const halo = halos.add({ position: m.pos, image: haloTexture(), color: GOAL.withAlpha(0), width: 96, height: 96 });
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
    api.current = { sync: syncAndRender, flyTo };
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
      if (id.startsWith("cluster:")) {
        const c = clusterById.get(id.slice(8));
        if (c) viewer.camera.flyTo({ destination: Cartesian3.fromDegrees(c.c.lng, c.c.lat, 3_000_000), duration: reducedMotion() ? 0 : 1.2 });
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
        candidates.push({ id, x: win.x, y: win.y, followed: data.current.followed.has(id), live: m.state === "live" });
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
        next = declutter(prioritize(candidates, w / 2, h / 2, Infinity), kind === "mini" ? 120 : 210, kind === "mini" ? 20 : 64).slice(0, MAX_OVERLAYS).map((c) => ({ slot: { key: `${kind}:${c.id}`, kind, id: c.id }, x: c.x, y: c.y }));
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
          .map((f) => ({ f, d: Cartesian3.distance(Cartesian3.fromDegrees(f.geo!.lng, f.geo!.lat, 0), Cartesian3.fromRadians(ground.longitude, ground.latitude, 0)) }))
          .filter((x) => x.d < 50_000)
          .sort((a, b) => a.d - b.d)
          .map(({ f }) => ({ fixtureId: f.id, lat: f.geo!.lat, lng: f.geo!.lng, modelKey: f.venue?.modelKey ?? null, capacity: f.venue?.capacity ?? null, color: f.home.primaryColor }));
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
      if (glowing.size || stadiums.busy) requestAnimationFrame(() => !viewer.isDestroyed() && scene.requestRender());
    };
    scene.postRender.addEventListener(onFrame);
    sync();
    setReady(true);

    return () => {
      usePaletteTargets.getState().set({ flyToFixture: null });
      if (DEBUG && window.__pwGlobe === debug) delete window.__pwGlobe;
      unsubGoals();
      handler.destroy();
      scene.postRender.removeEventListener(onFrame);
      stadiums.destroy();
      api.current = null;
      viewer.destroy();
    };
  }, []);

  // ── data → markers ────────────────────────────────────────────────────────
  useEffect(() => {
    api.current?.sync();
  }, [fixtureMap, followed, ready]);

  const byId = fixtureMap;
  return (
    <div className="absolute inset-0" data-testid="globe">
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
                <span className="-translate-x-1/2 translate-y-2 inline-flex items-center gap-1 h-5 px-1.5 rounded-sm bg-bg-1 border border-line font-mono text-[12px] text-text-md">
                  {c.key}
                  {c.live > 0 ? (
                    <>
                      <LiveDot />
                      <span className="text-live" aria-label={t("globe.liveCount", { count: c.live })}>{c.live}</span>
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
                  className="pointer-events-auto -translate-x-1/2 translate-y-2.5 inline-flex items-center gap-1 h-5 px-1.5 rounded-sm bg-bg-1 border border-line font-mono text-[12px] text-text-hi whitespace-nowrap hover:border-text-lo"
                >
                  {f.home.shortName} {f.homeGoals ?? "–"}–{f.awayGoals ?? "–"} {f.away.shortName}
                  <span className={live ? "text-live" : "text-text-lo"}>· {clockLabel(f, i18n.language)}</span>
                </button>
              </div>
            );
          return (
            <div key={s.key} ref={ref} className={base}>
              <button
                type="button"
                data-testid="globe-card"
                onClick={() => onOpen(f.id)}
                className="pointer-events-auto -translate-x-1/2 translate-y-3 w-[208px] flex flex-col gap-1 p-2 rounded-md bg-bg-1 border border-line text-start hover:border-text-lo"
              >
                <span className="flex items-center gap-1.5 font-display uppercase tracking-[0.04em] text-[14px] text-text-hi">
                  <Crest name={f.home.name} shortName={f.home.shortName} logoUrl={f.home.logoUrl} size={16} />
                  {f.home.shortName}
                  <span className="font-mono text-[16px] mx-auto tabular-nums">{f.homeGoals ?? "–"}–{f.awayGoals ?? "–"}</span>
                  {f.away.shortName}
                  <Crest name={f.away.name} shortName={f.away.shortName} logoUrl={f.away.logoUrl} size={16} />
                </span>
                <span className="flex items-center gap-1.5 font-mono text-[12px]">
                  {live && <LiveDot />}
                  <span className={live ? "text-live" : "text-text-md"}>{clockLabel(f, i18n.language)}</span>
                  {f.source !== "live" && <span className="ms-auto text-warn font-display tracking-[0.08em]">{t("common:replay.badge")}</span>}
                </span>
                {f.lastEvent && <span className={cx("text-[12px] text-text-md truncate")} dir="auto">{f.lastEvent}</span>}
              </button>
            </div>
          );
        })}
      </div>
      <div ref={credits} className="pw-globe-credits absolute bottom-1 start-2 text-[10px] text-text-lo [&_a]:text-text-lo" />
    </div>
  );
}
