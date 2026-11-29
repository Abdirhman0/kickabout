// Consumes ev:entity / ev:fixture / ev:play → Meilisearch upserts (§13).
import { createDb } from "@pw/db";
import { checks, createRedis, env, logger, onShutdown, startHealthServer } from "@pw/runtime";
import { startConsumers } from "./consumers.ts";
import { ensureIndex, indexName, meiliClient } from "./meili.ts";

const log = logger("index-worker");
const { sql, close } = createDb();
const redis = createRedis();
const client = meiliClient();
const port = env.int("INDEX_WORKER_PORT", env.int("PORT", 3004));
const health = await startHealthServer(port, {
  redis: checks.redis(redis),
  postgres: checks.postgres(sql),
  meilisearch: checks.http(`${env.str("MEILI_URL", "http://localhost:7700")}/health`),
});
await ensureIndex(client);
const stop = startConsumers(sql, client, redis, (m, e) => log.info(m, e));
log.info("started", { port, index: indexName() });

onShutdown(async () => {
  await stop();
  await health.close();
  redis.disconnect();
  await close();
});
