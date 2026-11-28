import { env, logger, onShutdown } from "@pw/runtime";
import { buildApp } from "./app.ts";
import { createDeps } from "./lib/deps.ts";
import { startBackgroundJobs } from "./jobs.ts";

const log = logger("api");
const deps = createDeps();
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
