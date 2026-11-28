// Ingest leader (§6): budget ledger, schedulers, provider adapters, normalizer, replay engine.
import { createDb } from "@pw/db";
import { checks, createRedis, env, logger, onShutdown, startHealthServer } from "@pw/runtime";

const log = logger("ingest-worker");
const { sql, close } = createDb();
const redis = createRedis();
const health = await startHealthServer(env.int("PORT", 3002), { redis: checks.redis(redis), postgres: checks.postgres(sql) });
log.info("started", { port: env.int("PORT", 3002) });

onShutdown(async () => {
  await health.close();
  redis.disconnect();
  await close();
});
