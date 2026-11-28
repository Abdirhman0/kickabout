import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { addHealthRoutes, checks } from "@pw/runtime";
import type { Deps } from "./lib/deps.ts";
import { installErrorHandler } from "./lib/http.ts";
import { installSession } from "./lib/session.ts";
import { modules } from "./modules/index.ts";

export type BuildOptions = { logger?: boolean; rateLimit?: boolean };

/** Builds the API app. Routes are mounted WITHOUT the /api prefix (Caddy strips it); `/api/*` aliases are added for direct dev access. */
export async function buildApp(deps: Deps, opts: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ? { level: process.env.LOG_LEVEL ?? "info" } : false,
    trustProxy: true,
    bodyLimit: 1_048_576,
  });
  installErrorHandler(app);
  await app.register(cookie);
  await app.register(rateLimit, {
    global: false,
    redis: opts.rateLimit === false ? undefined : deps.redis,
    keyGenerator: (req) => req.user?.id ?? req.ip,
    nameSpace: "rl:api:",
    skipOnError: true,
    ...(opts.rateLimit === false ? { max: 1_000_000 } : {}),
  });
  installSession(app, deps);
  addHealthRoutes(app, { postgres: checks.postgres(deps.sql), redis: checks.redis(deps.redis) });

  const mount = async (instance: FastifyInstance) => {
    for (const m of modules) await m(instance, deps);
  };
  await app.register(async (i) => mount(i));
  await app.register(async (i) => mount(i), { prefix: "/api" });
  return app;
}
