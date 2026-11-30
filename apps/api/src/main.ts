import { env, logger, onShutdown } from "@pw/runtime";
import { migrateUp } from "@pw/db";
import { ensureOperatorAdmin } from "@pw/db/accounts";
import { buildApp } from "./app.ts";
import { createDeps } from "./lib/deps.ts";
import { startBackgroundJobs } from "./jobs.ts";

const log = logger("api");
// Hosted deploys (Railway) have no separate migrate step: apply pending migrations on start (idempotent, safe to repeat).
if (env.bool("MIGRATE_ON_START", true)) {
  await migrateUp();
  log.info("migrations up to date");
}
const deps = createDeps();
// The operator's admin account from ADMIN_EMAIL / ADMIN_PASSWORD (no-op when unset).
try {
  if (await ensureOperatorAdmin(deps.db)) log.info("operator admin ready");
} catch (e) {
  log.error("operator admin not created", { e: String(e) });
}
const app = await buildApp(deps, { logger: env.str("LOG_LEVEL", "info") !== "silent" });
const stopJobs = startBackgroundJobs(deps, log);
const port = env.int("PORT", 3000);
await app.listen({ port, host: "0.0.0.0" });
log.info("api listening", { port });
onShutdown(async () => {
  stopJobs();
  await app.close();
  await deps.close();
});
