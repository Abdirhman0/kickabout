// Consumes ev:goal and ev:play → Web Push + rt:user toasts (§8.7).
import { createDb } from "@pw/db";
import { checks, createRedis, env, logger, onShutdown, startHealthServer } from "@pw/runtime";

const log = logger("notify-worker");
const { sql, close } = createDb();
const redis = createRedis();
const health = await startHealthServer(env.int("PORT", 3003), { redis: checks.redis(redis), postgres: checks.postgres(sql) });
log.info("started", { port: env.int("PORT", 3003) });

onShutdown(async () => {
  await health.close();
  redis.disconnect();
  await close();
});
