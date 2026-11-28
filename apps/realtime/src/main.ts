// WebSocket gateway (§8.6): rooms, snapshots on subscribe, Redis Pub/Sub fan-out.
import { createDb } from "@pw/db";
import { checks, createRedis, env, logger, onShutdown, startHealthServer } from "@pw/runtime";

const log = logger("realtime");
const { sql, close } = createDb();
const redis = createRedis();
const health = await startHealthServer(env.int("PORT", 3001), { redis: checks.redis(redis), postgres: checks.postgres(sql) });
log.info("started", { port: env.int("PORT", 3001) });

onShutdown(async () => {
  await health.close();
  redis.disconnect();
  await close();
});
