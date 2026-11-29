// Pure graph logic for the Explore tab (§10.4): season filter, adjacency, BFS hop distances, dimming levels.
import { EDGE_TYPES, type EdgeArrays } from "@pw/contracts";

export const UNREACHABLE = 255;

/** Opacity/brightness per BFS distance: d0 1.0 · d1 0.85 · d2 0.45 · d≥3 or unreachable 0.08. */
export function opacityFor(d: number): number {
  if (d === 0) return 1;
  if (d === 1) return 0.85;
  if (d === 2) return 0.45;
  return 0.08;
}
/** Focused node is drawn 1.6× larger. */
export const sizeFactorFor = (d: number): number => (d === 0 ? 1.6 : 1);
/** Labels: always for the focus, and for direct neighbors. */
export const labelFor = (d: number): boolean => d <= 1;
/** Edges: visible (at the dimmer endpoint's opacity) only if both ends are ≥ 0.45, else 0.04. */
export function edgeOpacityFor(a: number, b: number): number {
  return a >= 0.45 && b >= 0.45 ? Math.min(a, b) : 0.04;
}

const IN_LEAGUE = EDGE_TYPES.indexOf("IN_LEAGUE");
const PLAYED_FOR = EDGE_TYPES.indexOf("PLAYED_FOR");
const COACHED = EDGE_TYPES.indexOf("COACHED");

/**
 * Is an edge active in `season`? (null season = no filter.) Years are encoded 0 = unknown/open.
 * Structural edges (IN_COUNTRY, CLUB_COUNTRY) are always active; undated IN_LEAGUE (membership known only
 * for the current season) too. Career edges need a known start: start ≤ season ≤ (end || current).
 */
export function isEdgeActive(type: number, start: number, end: number, season: number | null, current: number): boolean {
  if (season === null) return true;
  if (type === PLAYED_FOR || type === COACHED) return start !== 0 && start <= season && season <= (end || current);
  if (type === IN_LEAGUE) return start === 0 || (start <= season && season <= (end || current));
  return true;
}

export function activeEdgeMask(e: EdgeArrays, season: number | null, current: number): Uint8Array {
  const m = new Uint8Array(e.src.length);
  for (let i = 0; i < m.length; i++) m[i] = isEdgeActive(e.type[i]!, e.start[i]!, e.end[i]!, season, current) ? 1 : 0;
  return m;
}

/** Compressed adjacency (CSR) over active edges, undirected. */
export interface Adjacency {
  offsets: Uint32Array;
  targets: Uint32Array;
}

export function buildAdjacency(nodeCount: number, e: EdgeArrays, mask?: Uint8Array): Adjacency {
  const deg = new Uint32Array(nodeCount + 1);
  const m = e.src.length;
  for (let i = 0; i < m; i++) {
    if (mask && !mask[i]) continue;
    deg[e.src[i]!]!++;
    deg[e.dst[i]!]!++;
  }
  const offsets = new Uint32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) offsets[i + 1] = offsets[i]! + deg[i]!;
  const fill = offsets.slice(0, nodeCount);
  const targets = new Uint32Array(offsets[nodeCount]!);
  for (let i = 0; i < m; i++) {
    if (mask && !mask[i]) continue;
    const s = e.src[i]!;
    const d = e.dst[i]!;
    targets[fill[s]!++] = d;
    targets[fill[d]!++] = s;
  }
  return { offsets, targets };
}

/** BFS hop distances from `focus` up to `maxDepth` (others = UNREACHABLE). */
export function bfsDistances(adj: Adjacency, nodeCount: number, focus: number, maxDepth = 3): Uint8Array {
  const dist = new Uint8Array(nodeCount).fill(UNREACHABLE);
  if (focus < 0 || focus >= nodeCount) return dist;
  dist[focus] = 0;
  let frontier = [focus];
  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next: number[] = [];
    for (const u of frontier) {
      for (let k = adj.offsets[u]!; k < adj.offsets[u + 1]!; k++) {
        const v = adj.targets[k]!;
        if (dist[v] === UNREACHABLE) {
          dist[v] = d;
          next.push(v);
        }
      }
    }
    frontier = next;
  }
  return dist;
}

/** Target opacity per node: no focus → everything at full opacity. */
export function nodeOpacities(dist: Uint8Array | null, nodeCount: number): Float32Array {
  const o = new Float32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) o[i] = dist ? opacityFor(dist[i]!) : 1;
  return o;
}

/** cubic-bezier(0.2, 0.8, 0.2, 1) approximation used for the 320 ms focus transition (§12.5). */
export function ease(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  // solve x(s)=c for the bezier with Newton steps
  let s = c;
  for (let i = 0; i < 5; i++) {
    const x = 3 * (1 - s) ** 2 * s * 0.2 + 3 * (1 - s) * s ** 2 * 0.2 + s ** 3 - c;
    const dx = 3 * (1 - s) ** 2 * 0.2 + 6 * (1 - s) * s * (0.2 - 0.2) + 3 * s ** 2 * (1 - 0.2);
    if (Math.abs(dx) < 1e-6) break;
    s = Math.min(1, Math.max(0, s - x / dx));
  }
  return 3 * (1 - s) ** 2 * s * 0.8 + 3 * (1 - s) * s ** 2 * 1 + s ** 3;
}

export const FOCUS_MS = 320;

/** Neighbours (distance 1) of a node, for the side panel count. */
export function degree(adj: Adjacency, i: number): number {
  return adj.offsets[i + 1]! - adj.offsets[i]!;
}

/** "#2FBF71" + opacity → rgba() string. Dimming blends toward transparency over the dark background. */
export function withAlpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${Math.round(a * 1000) / 1000})`;
}
