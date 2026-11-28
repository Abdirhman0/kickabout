import type { Redis } from "ioredis";
import { createDb, type Db } from "@pw/db";
import { createRedis, env } from "@pw/runtime";

export type Sql = ReturnType<typeof createDb>["sql"];

/** Everything a module needs. Created once in main.ts (or per test). */
export type Deps = {
  db: Db;
  sql: Sql;
  redis: Redis;
  config: {
    devTools: boolean;
    secureCookies: boolean;
    publicBaseUrl: string;
    demoPassword: string;
    useRealCrests: boolean;
  };
};

export function createDeps(overrides: Partial<{ databaseUrl: string; redisUrl: string }> = {}): Deps & { close(): Promise<void> } {
  const { db, sql, close } = createDb(overrides.databaseUrl);
  const redis = createRedis(overrides.redisUrl);
  return {
    db,
    sql,
    redis,
    config: {
      devTools: env.bool("DEV_TOOLS", env.bool("VITE_DEV_TOOLS", false)),
      secureCookies: env.str("PUBLIC_BASE_URL", "http://localhost:8080").startsWith("https://"),
      publicBaseUrl: env.str("PUBLIC_BASE_URL", "http://localhost:8080"),
      demoPassword: env.str("DEMO_PASSWORD", "demo-pass-2026"),
      useRealCrests: env.bool("USE_REAL_CRESTS", true),
    },
    async close() {
      await close();
      redis.disconnect();
    },
  };
}
