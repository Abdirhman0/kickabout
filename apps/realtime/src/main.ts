// WebSocket gateway (§8.6): rooms, snapshots on subscribe, Redis Pub/Sub fan-out. Stateless — run N instances.
import { createDb } from "@pw/db";
import { providerConfigFromEnv } from "@pw/providers";
import { createRedis, env, logger, onShutdown } from "@pw/runtime";
import { createGateway } from "./gateway.ts";

const log = logger("realtime");
const { db, close } = createDb();
const redis = createRedis();
const sub = createRedis();
const cfg = providerConfigFromEnv();
const gw = await createGateway({
  db,
  redis,
  sub,
  log,
  useRealCrests: env.bool("USE_REAL_CRESTS", true),
  providerConfigured: Boolean(cfg.keys[cfg.primary]),
});
const port = env.int("PORT", 3001);
await gw.app.listen({ port, host: "0.0.0.0" });
log.info("realtime listening", { port });

onShutdown(async () => {
  await gw.close();
  sub.disconnect();
  redis.disconnect();
  await close();
});
