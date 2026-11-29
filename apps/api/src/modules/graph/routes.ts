import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { GRAPH_KEYS, NeighborhoodQuery, err, type GraphManifest } from "@pw/contracts";
import { s3Config, storage } from "@pw/runtime";
import type { Deps } from "../../lib/deps.ts";
import { params, query } from "../../lib/http.ts";
import { neighborhood } from "./neighborhood.ts";

/** Browser-facing URL of a graph artifact: same-origin `/s3/<bucket>/<key>` (Caddy + Vite proxy MinIO there). */
export const artifactUrl = (key: string, version: string) => `/s3/${s3Config().bucket}/${key}?v=${encodeURIComponent(version)}`;

let cached: { at: number; manifest: GraphManifest } | null = null;
const TTL_MS = 60_000;

export async function loadManifest(force = false): Promise<GraphManifest | null> {
  if (!force && cached && Date.now() - cached.at < TTL_MS) return cached.manifest;
  const meta = await storage.getBuffer(GRAPH_KEYS.meta);
  if (!meta) return null;
  const m = JSON.parse(meta.toString("utf8")) as { version: string; generatedAt: string; nodeCount: number; edgeCount: number; notabilityThreshold: number; seasons: { min: number; max: number } };
  const manifest: GraphManifest = {
    version: m.version,
    generatedAt: m.generatedAt,
    nodeCount: m.nodeCount,
    edgeCount: m.edgeCount,
    notabilityThreshold: m.notabilityThreshold,
    seasons: m.seasons,
    urls: { nodes: artifactUrl(GRAPH_KEYS.nodes, m.version), edges: artifactUrl(GRAPH_KEYS.edges, m.version), meta: artifactUrl(GRAPH_KEYS.meta, m.version) },
    // .bin sizes follow from the counts (§10.3 layout): 8-byte header + per-row widths
    bytes: { nodes: 8 + m.nodeCount * 17, edges: 8 + m.edgeCount * 13, meta: meta.length },
  };
  cached = { at: Date.now(), manifest };
  return manifest;
}

/**
 * DEPRECATED (v2 Phase D): the world-graph Explore page is replaced by Discover (`/discover/*`). Kept read-only
 * until the v1 Explore page is removed from the web app; responses carry `Deprecation: true` + a successor link.
 */
const deprecated = { deprecation: "true", link: '</api/discover/connect>; rel="successor-version"' };

/** Graph routes (§8.4): world-tier manifest + detail-tier neighborhoods. */
export default async function graphRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get("/graph/manifest", async (_req, reply) => {
    const m = await loadManifest();
    if (!m) throw err("NOT_FOUND", "Graph not built yet (run graph-builder layout)");
    return reply.headers({ ...deprecated, "cache-control": "public, max-age=60" }).send(m);
  });

  app.get("/graph/neighborhood/:entityId", async (req, reply) => {
    const { entityId } = params(req, z.object({ entityId: z.string().uuid() }));
    const { hops, season } = query(req, NeighborhoodQuery);
    return reply.headers({ ...deprecated, "cache-control": "public, max-age=60" }).send(await neighborhood(deps.sql, entityId, hops, season ?? null));
  });
}
