// Consumes ev:entity / ev:fixture → Meilisearch upserts (§13).
import { createDb } from "@pw/db";
import { checks, createRedis, env, logger, onShutdown, startHealthServer } from "@pw/runtime";

const log = logger("index-worker");
const { sql, close } = createDb();
const redis = createRedis();
const health = await startHealthServer(env.int("PORT", 3004), { redis: checks.redis(redis), postgres: checks.postgres(sql), meilisearch: checks.http(`${env.str("MEILI_URL", "http://localhost:7700")}/health`) });
log.info("started", { port: env.int("PORT", 3004) });

onShutdown(async () => {
  await health.close();
  redis.disconnect();
  await close();
});
