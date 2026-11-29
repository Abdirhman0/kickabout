// Binary world-graph loader with progress (§10.3): manifest → nodes.bin + edges.bin + meta.json.
import { decodeEdges, decodeNodes, type EdgeArrays, type GraphManifest, type GraphMeta, type NodeArrays } from "@pw/contracts";
import { get } from "../../lib/api.ts";

export interface WorldGraph {
  manifest: GraphManifest;
  nodes: NodeArrays;
  edges: EdgeArrays;
  meta: GraphMeta;
  indexById: Map<string, number>;
}

export type Progress = { stage: "manifest" | "nodes" | "edges" | "meta" | "build"; loaded: number; total: number };

/** Reads a response body chunk by chunk, reporting bytes received. */
export async function fetchWithProgress(url: string, expected: number, onBytes: (n: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!res.body) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }
  const total = Number(res.headers.get("content-length")) || expected;
  const out = new Uint8Array(total);
  let grown = out;
  let n = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > grown.length) {
      const bigger = new Uint8Array(Math.max(grown.length * 2, n + value.length));
      bigger.set(grown.subarray(0, n));
      grown = bigger;
    }
    grown.set(value, n);
    n += value.length;
    onBytes(value.length);
  }
  return grown.buffer.slice(0, n);
}

export async function loadWorldGraph(onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<WorldGraph> {
  onProgress({ stage: "manifest", loaded: 0, total: 1 });
  const manifest = await get<GraphManifest>("/graph/manifest");
  const total = manifest.bytes.nodes + manifest.bytes.edges + manifest.bytes.meta;
  let loaded = 0;
  const tick = (stage: Progress["stage"]) => (n: number) => {
    loaded += n;
    onProgress({ stage, loaded: Math.min(loaded, total), total });
  };
  const [nb, eb, mb] = await Promise.all([
    fetchWithProgress(manifest.urls.nodes, manifest.bytes.nodes, tick("nodes"), signal),
    fetchWithProgress(manifest.urls.edges, manifest.bytes.edges, tick("edges"), signal),
    fetchWithProgress(manifest.urls.meta, manifest.bytes.meta, tick("meta"), signal),
  ]);
  onProgress({ stage: "build", loaded: total, total });
  const nodes = decodeNodes(nb);
  const edges = decodeEdges(eb);
  const meta = JSON.parse(new TextDecoder().decode(mb)) as GraphMeta;
  const indexById = new Map<string, number>();
  for (let i = 0; i < nodes.idIndex.length; i++) indexById.set(meta.ids[nodes.idIndex[i]!]!, i);
  return { manifest, nodes, edges, meta, indexById };
}
