// Consumes ev:goal and ev:play (consumer group `notify`) → Web Push + rt:user toasts (§8.7). Run N instances.
import * as webpush from "web-push";
import { createDb } from "@pw/db";
import { checks, createRedis, env, logger, onShutdown, startHealthServer } from "@pw/runtime";
import { NotifyWorker, type PushSender } from "./worker.ts";

const log = logger("notify-worker");
const { db, sql, close } = createDb();
const redis = createRedis();

const pub = env.str("VAPID_PUBLIC_KEY", "");
const priv = env.str("VAPID_PRIVATE_KEY", "");
let push: PushSender | null = null;
if (pub && priv) {
  webpush.setVapidDetails(env.str("VAPID_SUBJECT", "mailto:demo@example.com"), pub, priv);
  push = (s, payload) => webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
} else log.warn("VAPID keys missing — Web Push disabled (toasts still delivered)");

const reader = createRedis();
const worker = new NotifyWorker({ db, redis, reader, log, push });
const port = env.int("PORT", 3003);
const health = await startHealthServer(port, { redis: checks.redis(redis), postgres: checks.postgres(sql) });
log.info("started", { port, consumer: worker.consumer, push: Boolean(push) });
void worker.run();

onShutdown(async () => {
  worker.stop();
  await health.close();
  reader.disconnect();
  redis.disconnect();
  await close();
});
