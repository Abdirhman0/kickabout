import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { createRedis } from "@pw/runtime";
import { buildApp } from "../src/app.ts";
import type { Deps } from "../src/lib/deps.ts";

/** Spins up an isolated DB + redis db + app for an integration test file. */
export async function createHarness(opts: { redisDb?: number; rateLimit?: boolean } = {}) {
  const t: TestDb = await createTestDb("pwapi");
  const redis = createRedis((process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, ""), { db: opts.redisDb ?? 14 });
  await redis.flushdb();
  const deps: Deps = {
    db: t.db,
    sql: t.sql,
    redis,
    config: { devTools: true, secureCookies: false, publicBaseUrl: "http://localhost:8080", demoPassword: "demo-pass-2026", useRealCrests: true },
  };
  const app: FastifyInstance = await buildApp(deps, { rateLimit: opts.rateLimit ?? false });
  await app.ready();
  return {
    app,
    deps,
    db: t.db,
    sql: t.sql,
    redis,
    async close() {
      await app.close();
      redis.disconnect();
      await t.drop();
    },
  };
}
export type Harness = Awaited<ReturnType<typeof createHarness>>;

/** A cookie-jar client around app.inject. */
export function client(app: FastifyInstance) {
  let cookie = "";
  const send = async (method: string, url: string, payload?: unknown): Promise<LightMyRequestResponse> => {
    const res = await app.inject({
      method: method as "GET",
      url,
      payload: payload as Record<string, unknown> | undefined,
      headers: cookie ? { cookie } : {},
    });
    const set = res.headers["set-cookie"];
    if (set) {
      const first = (Array.isArray(set) ? set : [set])[0]!.split(";")[0]!;
      cookie = first.endsWith("=") ? "" : first;
    }
    return res;
  };
  return {
    get: (u: string) => send("GET", u),
    post: (u: string, b?: unknown) => send("POST", u, b ?? {}),
    patch: (u: string, b?: unknown) => send("PATCH", u, b ?? {}),
    put: (u: string, b?: unknown) => send("PUT", u, b ?? {}),
    del: (u: string, b?: unknown) => send("DELETE", u, b),
    get cookie() {
      return cookie;
    },
  };
}

let n = 0;
export async function registerUser(app: FastifyInstance, over: Record<string, unknown> = {}) {
  const c = client(app);
  const email = `user${Date.now()}${n++}@test.local`;
  const res = await c.post("/api/auth/register", { email, password: "password123", displayName: "Tester", locale: "en", consent: true, ...over });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  return { c, me: res.json() as { id: string; email: string } };
}
