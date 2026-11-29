// Knowledge-graph contracts + binary artifact codec (§10.2–10.3) — owned by the graph workstream.
// The codec is pure TypeScript (ArrayBuffer/DataView) so graph-builder (Node) and web share it.
import { z } from "zod";

export const NODE_TYPES = ["country", "league", "club", "player", "coach"] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export const NodeTypeSchema = z.enum(NODE_TYPES);

export const EDGE_TYPES = ["IN_COUNTRY", "IN_LEAGUE", "CLUB_COUNTRY", "PLAYED_FOR", "COACHED"] as const;
export type EdgeType = (typeof EDGE_TYPES)[number];
export const EdgeTypeSchema = z.enum(EDGE_TYPES);

/** Object keys in MinIO (public-read prefix `graph/`). */
export const GRAPH_KEYS = {
  nodes: "graph/world/nodes.bin",
  edges: "graph/world/edges.bin",
  meta: "graph/world/meta.json",
} as const;
/** Wikidata aliases per club QID (written by graph-builder `load`, read by index-worker). */
export const ALIASES_KEY = "graph/aliases.json";

export const GraphMeta = z.object({
  version: z.string(),
  generatedAt: z.string(),
  nodeCount: z.number().int(),
  edgeCount: z.number().int(),
  /** Players are in the world tier with notability ≥ this (or currently in a tier-1 league). */
  notabilityThreshold: z.number().int(),
  seasons: z.object({ min: z.number().int(), max: z.number().int() }),
  /** Entity uuid per id-index. */
  ids: z.array(z.string()),
  labels: z.array(z.string()),
});
export type GraphMeta = z.infer<typeof GraphMeta>;

export const GraphManifest = z.object({
  version: z.string(),
  generatedAt: z.string(),
  nodeCount: z.number().int(),
  edgeCount: z.number().int(),
  notabilityThreshold: z.number().int(),
  seasons: z.object({ min: z.number().int(), max: z.number().int() }),
  urls: z.object({ nodes: z.string(), edges: z.string(), meta: z.string() }),
  bytes: z.object({ nodes: z.number().int(), edges: z.number().int(), meta: z.number().int() }),
});
export type GraphManifest = z.infer<typeof GraphManifest>;

export const GraphNode = z.object({ id: z.string().uuid(), type: NodeTypeSchema, label: z.string(), distance: z.number().int() });
export type GraphNode = z.infer<typeof GraphNode>;
export const GraphEdge = z.object({
  source: z.string().uuid(),
  target: z.string().uuid(),
  type: EdgeTypeSchema,
  start: z.number().int().nullable(),
  end: z.number().int().nullable(),
});
export type GraphEdge = z.infer<typeof GraphEdge>;
export const Neighborhood = z.object({
  focus: GraphNode,
  hops: z.number().int(),
  season: z.number().int().nullable(),
  nodes: z.array(GraphNode),
  edges: z.array(GraphEdge),
  truncated: z.boolean(),
});
export type Neighborhood = z.infer<typeof Neighborhood>;
export const NeighborhoodQuery = z.object({
  hops: z.coerce.number().int().min(1).max(2).default(2),
  season: z.coerce.number().int().min(1850).max(2100).optional(),
});

// ── binary codec ─────────────────────────────────────────────────────────────
// nodes.bin  : "PWN1" | u32 n | f32 x[n] | f32 y[n] | f32 size[n] | u32 idIndex[n] | u8 type[n]
// edges.bin  : "PWE1" | u32 m | u32 src[m] | u32 dst[m] | u16 startYear[m] | u16 endYear[m] | u8 type[m]
// (little-endian; 0 for startYear/endYear = unknown / open). src/dst are node indexes.

export interface NodeArrays {
  x: Float32Array;
  y: Float32Array;
  size: Float32Array;
  idIndex: Uint32Array;
  type: Uint8Array;
}
export interface EdgeArrays {
  src: Uint32Array;
  dst: Uint32Array;
  start: Uint16Array;
  end: Uint16Array;
  type: Uint8Array;
}

const MAGIC_N = 0x314e5750; // "PWN1" little-endian
const MAGIC_E = 0x31455750; // "PWE1"

function copyInto(buf: ArrayBuffer, offset: number, arr: ArrayBufferView): number {
  new Uint8Array(buf, offset, arr.byteLength).set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
  return offset + arr.byteLength;
}

export function encodeNodes(n: NodeArrays): ArrayBuffer {
  const count = n.x.length;
  const buf = new ArrayBuffer(8 + count * (4 * 4 + 1));
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC_N, true);
  dv.setUint32(4, count, true);
  let o = 8;
  for (const a of [n.x, n.y, n.size, n.idIndex, n.type]) o = copyInto(buf, o, a);
  return buf;
}

export function encodeEdges(e: EdgeArrays): ArrayBuffer {
  const count = e.src.length;
  const buf = new ArrayBuffer(8 + count * (4 * 2 + 2 * 2 + 1));
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC_E, true);
  dv.setUint32(4, count, true);
  let o = 8;
  for (const a of [e.src, e.dst, e.start, e.end, e.type]) o = copyInto(buf, o, a);
  return buf;
}

/** Copies a slice so typed arrays are always aligned regardless of the source buffer's offset. */
function slice<T extends ArrayBufferView>(buf: ArrayBuffer, offset: number, bytes: number, make: (b: ArrayBuffer) => T): T {
  return make(buf.slice(offset, offset + bytes));
}

export function decodeNodes(buf: ArrayBuffer): NodeArrays {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC_N) throw new Error("nodes.bin: bad magic");
  const n = dv.getUint32(4, true);
  let o = 8;
  const f = () => {
    const a = slice(buf, o, n * 4, (b) => new Float32Array(b));
    o += n * 4;
    return a;
  };
  const x = f();
  const y = f();
  const size = f();
  const idIndex = slice(buf, o, n * 4, (b) => new Uint32Array(b));
  o += n * 4;
  const type = slice(buf, o, n, (b) => new Uint8Array(b));
  return { x, y, size, idIndex, type };
}

export function decodeEdges(buf: ArrayBuffer): EdgeArrays {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC_E) throw new Error("edges.bin: bad magic");
  const m = dv.getUint32(4, true);
  let o = 8;
  const src = slice(buf, o, m * 4, (b) => new Uint32Array(b));
  o += m * 4;
  const dst = slice(buf, o, m * 4, (b) => new Uint32Array(b));
  o += m * 4;
  const start = slice(buf, o, m * 2, (b) => new Uint16Array(b));
  o += m * 2;
  const end = slice(buf, o, m * 2, (b) => new Uint16Array(b));
  o += m * 2;
  const type = slice(buf, o, m, (b) => new Uint8Array(b));
  return { src, dst, start, end, type };
}
