/** `pnpm db:seed` — (re)creates the fictional demo world. Safe to re-run: only `is_demo` rows are replaced. */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, databaseUrl } from "../client.ts";
import { ensureDatabase, migrateUp } from "../migrate.ts";
import { seedDemo } from "./seed.ts";
import { ensureOperatorAdmin, seedDemoCoaches } from "./accounts.ts";

/** Loads the repo-root .env without overriding variables that are already set. */
function loadEnv() {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 7; i++) {
    const f = join(dir, ".env");
    if (existsSync(f)) {
      for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/.exec(line);
        if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = (m[2] ?? "").replace(/^(['"])(.*)\1$/, "$2");
      }
      return;
    }
    dir = resolve(dir, "..");
  }
}

loadEnv();
const password = process.env.DEMO_PASSWORD;
if (!password || password.length < 8) {
  console.error("DEMO_PASSWORD must be set (≥ 8 characters) — see .env.example");
  process.exit(1);
}
const url = databaseUrl();
await ensureDatabase(url);
await migrateUp(url);
const { db, close } = createDb(url, { max: 2 });
try {
  const t0 = Date.now();
  const summary = await seedDemo(db, { password }) as Record<string, number>;
  summary.coaches = await seedDemoCoaches(db, password);
  summary.operatorAdmin = (await ensureOperatorAdmin(db)) ? 1 : 0;
  console.log(`seed ok in ${Date.now() - t0} ms → ${new URL(url).pathname.slice(1)}`);
  console.table(summary);
} finally {
  await close();
}
