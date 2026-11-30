// Ingest worker (§6): exactly one active leader (Redis lock `lock:ingest`, TTL 30 s, renew 10 s) runs the budget-aware
// schedulers, manual queue, normalizer, replay engine and its own outbox publisher. Followers stay idle and keep trying.
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { createDb } from "@pw/db";
import { createOpenSources, createProviders } from "@pw/providers";
import Fastify from "fastify";
import { addHealthRoutes, checks, createRedis, env, logger, onShutdown } from "@pw/runtime";
import { LeaderLock } from "./leader.ts";
import { IngestWorker } from "./worker.ts";

const log = logger("ingest-worker");
const { db, sql, close } = createDb();
const redis = createRedis();
const providers = createProviders({ db, redis });
const open = createOpenSources({ db });
const worker = new IngestWorker({ db, redis, providers, log, open });
const instance = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

const lock = new LeaderLock(redis, instance, {
  onAcquire: () => {
    log.info("leader acquired", { instance });
    worker.start();
  },
  onLose: async () => {
    log.warn("leader lost", { instance });
    await worker.stop();
  },
});
lock.start();

const port = env.int("PORT", 3002);
const health = Fastify({ logger: false });
addHealthRoutes(health, { redis: checks.redis(redis), postgres: checks.postgres(sql) });
health.get("/status", async () => ({
  instance, leader: lock.leader, providerConfigured: providers.configured, primary: providers.config.primary,
  open: worker.open?.status() ?? null, logos: worker.logos.stats,
}));
await health.listen({ port, host: "0.0.0.0" });
log.info("started", { port, instance, providerConfigured: providers.configured, openSources: open.enabled, competitions: open.competitions.length });

onShutdown(async () => {
  await lock.stop();
  await health.close();
  redis.disconnect();
  await close();
});
