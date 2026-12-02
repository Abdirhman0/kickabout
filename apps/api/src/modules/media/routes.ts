// GET /media/* — serves the public media prefixes (team/league logos, graph files) from the bucket.
// Needed where the bucket can't be made public-read (Railway buckets are private): storage.publicUrl then points here.
import type { FastifyInstance } from "fastify";
import { storage } from "@pw/runtime";
import type { Deps } from "../../lib/deps.ts";

const PUBLIC_PREFIXES = ["logos/", "graph/"];
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml", webp: "image/webp", json: "application/json" };

export default async function mediaRoutes(app: FastifyInstance, _deps: Deps): Promise<void> {
  app.get("/media/*", async (req, reply) => {
    const key = (req.params as { "*": string })["*"] ?? "";
    if (!PUBLIC_PREFIXES.some((p) => key.startsWith(p)) || key.includes("..")) return reply.code(404).send();
    const buf = await storage.getBuffer(key);
    if (!buf) return reply.code(404).send();
    const ext = key.split(".").pop()?.toLowerCase() ?? "";
    return reply
      .header("Content-Type", TYPES[ext] ?? "application/octet-stream")
      .header("Cache-Control", "public, max-age=604800, immutable")
      .header("X-Content-Type-Options", "nosniff")
      .send(buf);
  });
}
