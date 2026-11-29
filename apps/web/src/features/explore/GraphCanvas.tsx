// sigma.js v3 renderer for the world graph with focus + dimming (§10.4).
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import Graph from "graphology";
import Sigma from "sigma";
import { NODE_TYPES } from "@pw/contracts";
import { colors } from "@pw/design-tokens";
import {
  FOCUS_MS, activeEdgeMask, buildAdjacency, bfsDistances, edgeOpacityFor, ease, labelFor, nodeOpacities, sizeFactorFor, withAlpha, type Adjacency,
} from "./focus.ts";
import type { WorldGraph } from "./graphData.ts";

export interface GraphCanvasHandle {
  /** Camera fly-to + focus (palette / URL). */
  focusIndex: (i: number | null, opts?: { animateCamera?: boolean }) => void;
  adjacency: () => Adjacency | null;
}

/** Node colour per type from the design tokens (`--graph-*`); CSS variables win when present. */
export function typeColors(): string[] {
  const css = typeof window !== "undefined" ? getComputedStyle(document.documentElement) : null;
  return NODE_TYPES.map((t) => css?.getPropertyValue(`--graph-${t}`).trim() || colors[`graph-${t}` as keyof typeof colors]);
}

export function GraphCanvas({
  world, season, current, focus, onSelect, onFps, onAdjacency, ref,
}: {
  world: WorldGraph;
  season: number | null;
  current: number;
  focus: number | null;
  onSelect: (i: number | null) => void;
  onFps?: (fps: number) => void;
  /** Called after the season filter rebuilt the adjacency (the side panel's degree depends on it). */
  onAdjacency?: () => void;
  ref?: Ref<GraphCanvasHandle>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const state = useRef({
    n: world.nodes.x.length,
    cur: new Float32Array(world.nodes.x.length).fill(1),
    dist: null as Uint8Array | null,
    renderActive: new Uint8Array(0),
    renderOf: new Uint32Array(0),
    adj: null as Adjacency | null,
    anim: 0,
    focus: null as number | null,
    hasSeason: false,
  });
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onAdjacencyRef = useRef(onAdjacency);
  onAdjacencyRef.current = onAdjacency;

  // build graphology + sigma once per world
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const { nodes, edges, meta } = world;
    const palette = typeColors();
    const g = new Graph({ type: "undirected", multi: false, allowSelfLoops: false });
    const n = nodes.x.length;
    for (let i = 0; i < n; i++) {
      g.addNode(String(i), { x: nodes.x[i], y: nodes.y[i], size: nodes.size[i], label: meta.labels[nodes.idIndex[i]!], color: palette[nodes.type[i]!], t: nodes.type[i] });
    }
    // one rendered edge per node pair; raw edges keep their own season ranges
    const m = edges.src.length;
    const renderOf = new Uint32Array(m);
    const keyIndex = new Map<string, number>();
    let r = 0;
    for (let i = 0; i < m; i++) {
      const a = edges.src[i]!;
      const b = edges.dst[i]!;
      if (a === b) continue;
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      let idx = keyIndex.get(k);
      if (idx === undefined) {
        idx = r++;
        keyIndex.set(k, idx);
        g.addEdgeWithKey(String(idx), String(a), String(b), { i: idx });
      }
      renderOf[i] = idx;
    }
    const s = state.current;
    s.n = n;
    s.cur = new Float32Array(n).fill(1);
    s.renderOf = renderOf;
    s.renderActive = new Uint8Array(r).fill(1);
    const edgeBase = colors["text-lo"];
    const sigma = new Sigma(g, el, {
      hideEdgesOnMove: true,
      hideLabelsOnMove: false,
      renderEdgeLabels: false,
      labelFont: "IBM Plex Sans, IBM Plex Sans Arabic, sans-serif",
      labelSize: 12,
      labelColor: { color: colors["text-hi"] },
      labelRenderedSizeThreshold: 9,
      labelDensity: 0.4,
      defaultEdgeColor: edgeBase,
      minCameraRatio: 0.002,
      maxCameraRatio: 4,
      zIndex: true,
      nodeReducer: (key, data) => {
        const i = +key;
        const o = s.cur[i]!;
        const d = s.dist ? s.dist[i]! : null;
        const res: Record<string, unknown> = { ...data, color: o >= 0.999 ? data.color : withAlpha(data.color as string, o) };
        if (d !== null) {
          res.size = (data.size as number) * sizeFactorFor(d);
          res.forceLabel = labelFor(d);
          if (!labelFor(d) && o < 0.45) res.label = null;
          res.zIndex = d === 0 ? 3 : d === 1 ? 2 : d === 2 ? 1 : 0;
        }
        return res;
      },
      edgeReducer: (key, data) => {
        const ri = +key;
        if (!s.renderActive[ri]) return { ...data, hidden: true };
        const [a, b] = g.extremities(key);
        const op = s.dist ? edgeOpacityFor(s.cur[+a]!, s.cur[+b]!) : s.hasSeason ? 0.2 : 0.08;
        return { ...data, color: withAlpha(edgeBase, op), zIndex: op >= 0.45 ? 1 : 0 };
      },
    });
    sigma.on("clickNode", ({ node }) => onSelectRef.current(+node));
    sigma.on("clickStage", () => onSelectRef.current(null));
    sigmaRef.current = sigma;
    // dev/e2e hook: lets tests and the fps check read the renderer state (dev, e2e and showcase builds)
    if (import.meta.env.DEV || import.meta.env.VITE_E2E === "true" || import.meta.env.VITE_DEV_TOOLS === "true") (window as unknown as { __pwGraph?: unknown }).__pwGraph = { sigma, state: s };

    // fps meter (§10.4 performance target is recorded from this)
    let frames = 0;
    let last = performance.now();
    let raf = 0;
    const loop = () => {
      frames++;
      const now = performance.now();
      if (now - last >= 1000) {
        onFps?.(Math.round((frames * 1000) / (now - last)));
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(loop);
    };
    if (onFps) raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(s.anim);
      sigma.kill();
      sigmaRef.current = null;
    };
  }, [world]);

  // season filter → active edges + adjacency, then (re)apply focus
  useEffect(() => {
    const s = state.current;
    const mask = activeEdgeMask(world.edges, season, current);
    const ra = new Uint8Array(s.renderActive.length);
    for (let i = 0; i < mask.length; i++) if (mask[i]) ra[s.renderOf[i]!] = 1;
    s.renderActive = ra;
    s.hasSeason = season !== null;
    s.adj = buildAdjacency(s.n, world.edges, mask);
    applyFocus(focus, false);
    onAdjacencyRef.current?.();
  }, [world, season, current]);

  useEffect(() => {
    applyFocus(focus, true);
  }, [focus]);

  function applyFocus(i: number | null, animateCamera: boolean) {
    const s = state.current;
    const sigma = sigmaRef.current;
    if (!sigma || !s.adj) return;
    s.focus = i;
    const prev = s.dist;
    s.dist = i === null ? null : bfsDistances(s.adj, s.n, i, 3);
    const target = nodeOpacities(s.dist, s.n);
    cancelAnimationFrame(s.anim);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // A full refresh re-runs the reducers for every node/edge (~200 ms at 70k nodes / 210k edges), so it happens
    // once: everything outside the old and new 2-hop neighbourhoods jumps to its target, then only that
    // neighbourhood (and its edges) is animated over 320 ms with partial refreshes (~1–5 ms each).
    const animated: number[] = [];
    for (let j = 0; j < s.n; j++) {
      const near = (s.dist !== null && s.dist[j]! <= 2) || (prev !== null && prev[j]! <= 2);
      if (s.cur[j] !== target[j] && near) animated.push(j);
      else s.cur[j] = target[j]!;
    }
    const from = Float32Array.from(animated, (j) => s.cur[j]!);
    const g = sigma.getGraph();
    const nodeKeys = animated.map(String);
    const edgeKeys = new Set<string>();
    if (animated.length < 20_000) for (const k of nodeKeys) g.forEachEdge(k, (e) => void edgeKeys.add(e));
    const partial = animated.length < 20_000 ? { nodes: nodeKeys, edges: [...edgeKeys] } : null;
    sigma.refresh();
    const t0 = performance.now();
    const step = () => {
      const tt = (performance.now() - t0) / FOCUS_MS;
      // hidden tabs get no animation frames: jump straight to the final state
      const k = reduce || tt >= 1 || document.visibilityState === "hidden" || !partial ? 1 : ease(tt);
      animated.forEach((j, x) => (s.cur[j] = from[x]! + (target[j]! - from[x]!) * k));
      if (partial) sigma.refresh({ partialGraph: partial });
      else sigma.refresh();
      if (k < 1) s.anim = requestAnimationFrame(step);
    };
    if (animated.length) step();
    if (i !== null && animateCamera) {
      const d = sigma.getNodeDisplayData(String(i));
      if (d) void sigma.getCamera().animate({ x: d.x, y: d.y, ratio: Math.min(sigma.getCamera().ratio, 0.12) }, { duration: reduce ? 0 : 600 });
    }
  }

  useImperativeHandle(ref, () => ({
    focusIndex: (i, opts) => applyFocus(i, opts?.animateCamera ?? true),
    adjacency: () => state.current.adj,
  }));

  return <div ref={container} className="absolute inset-0" data-testid="graph-canvas" />;
}
