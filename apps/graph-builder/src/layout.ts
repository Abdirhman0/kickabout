// Pure layout helpers (§10.3): world-tier threshold, deterministic seed positions, node sizes.
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import type { NodeType } from "@pw/contracts";

export const WORLD_CAP = 80_000;
export const MIN_THRESHOLD = 5;

/** FNV-1a 32-bit. */
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface PlayerTierInfo { notability: number; tier1: boolean }

/**
 * Smallest notability threshold T ≥ MIN_THRESHOLD so that fixed nodes + players(notability ≥ T or tier-1)
 * fit under the cap. If even tier-1-only players overflow, tier-1 players are also filtered by T.
 */
export function selectThreshold(players: PlayerTierInfo[], fixedNodes: number, cap = WORLD_CAP): { threshold: number; players: number; tier1Filtered: boolean } {
  const max = players.reduce((m, p) => Math.max(m, p.notability), 0);
  for (let t = MIN_THRESHOLD; t <= max + 1; t++) {
    const n = players.filter((p) => p.notability >= t || p.tier1).length;
    if (fixedNodes + n <= cap) return { threshold: t, players: n, tier1Filtered: false };
  }
  for (let t = MIN_THRESHOLD; t <= max + 1; t++) {
    const n = players.filter((p) => p.notability >= t).length;
    if (fixedNodes + n <= cap) return { threshold: t, players: n, tier1Filtered: true };
  }
  return { threshold: max + 1, players: 0, tier1Filtered: true };
}

export interface SeedNode { id: string; type: NodeType; parent: string | null; lon?: number; lat?: number; notability: number }

export const SCALE = 1000;
const RING: Record<NodeType, number> = { country: 0, league: 40, club: 15, player: 4, coach: 4 };

/** Equirectangular projection, scale 1000 (x ∈ [-1000, 1000]). */
export function project(lon: number, lat: number): { x: number; y: number } {
  return { x: (lon / 180) * SCALE, y: (lat / 180) * SCALE };
}

/**
 * Seeds: countries at their projected lon/lat; every other node on a ring around its parent
 * (league→country r=40, club→league r=15, player/coach→club r=4) with the angle given by hash(id) order.
 * Parents must be listed before children (country, league, club, player/coach).
 */
export function seedPositions(nodes: SeedNode[]): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>();
  const children = new Map<string, SeedNode[]>();
  for (const n of nodes) {
    if (n.type === "country") {
      pos.set(n.id, project(n.lon ?? 0, n.lat ?? 0));
      continue;
    }
    const k = n.parent ?? "__root";
    const list = children.get(k) ?? [];
    list.push(n);
    children.set(k, list);
  }
  for (const list of children.values()) list.sort((a, b) => hash32(a.id) - hash32(b.id) || a.id.localeCompare(b.id));
  const place = (parentId: string) => {
    const list = children.get(parentId);
    if (!list) return;
    const c = pos.get(parentId) ?? { x: 0, y: 0 };
    list.forEach((n, i) => {
      // rings get wider for crowded parents so seeds don't coincide
      const r = RING[n.type] * (1 + Math.floor(i / 64) * 0.5);
      const a = (2 * Math.PI * (i % 64)) / Math.min(64, list.length) + (Math.floor(i / 64) * Math.PI) / 64;
      pos.set(n.id, { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
    });
    for (const n of list) place(n.id);
  };
  for (const n of nodes) if (n.type === "country") place(n.id);
  // orphans (no parent) around the origin
  const roots = children.get("__root") ?? [];
  roots.forEach((n, i) => {
    const a = (2 * Math.PI * i) / Math.max(1, roots.length);
    pos.set(n.id, { x: 60 * Math.cos(a), y: 60 * Math.sin(a) });
    place(n.id);
  });
  return pos;
}

export function nodeSize(type: NodeType, notability: number, tier: number | null = null): number {
  const l = Math.log2(1 + Math.max(0, notability));
  switch (type) {
    case "country": return 7;
    case "league": return tier === 1 ? 5 : 3.5;
    case "club": return 1.5 + l * 0.5;
    case "coach": return 1.2 + l * 0.2;
    case "player": return 0.8 + l * 0.25;
  }
}

export const FA2_SETTINGS = { barnesHutOptimize: true, gravity: 0.5, scalingRatio: 8, slowDown: 5 } as const;

/** Runs ForceAtlas2 in place (countries pinned via the `fixed` attribute). Deterministic for identical input order. */
export function runForceAtlas2(graph: Graph, iterations = 300): void {
  forceAtlas2.assign(graph, { iterations, settings: FA2_SETTINGS });
}
