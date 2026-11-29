// `pnpm --filter @pw/index-worker rebuild` — full rebuild of the `entities` index from Postgres.
import { createDb } from "@pw/db";
import { logger } from "@pw/runtime";
import { rebuild } from "./indexer.ts";
import { meiliClient } from "./meili.ts";

const log = logger("index-worker");
const { sql, close } = createDb();
try {
  await rebuild(sql, meiliClient(), { log: (m, e) => log.info(m, e) });
} catch (e) {
  log.error("rebuild failed", { error: (e as Error).stack ?? String(e) });
  process.exitCode = 1;
} finally {
  await close();
}
