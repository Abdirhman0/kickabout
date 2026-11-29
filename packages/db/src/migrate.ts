import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb, databaseUrl } from "./client.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readSql = (f: string) => readFileSync(join(root, "sql", f), "utf8");

/** Applies pre.sql → drizzle migrations → post.sql. Idempotent. */
export async function migrateUp(url = databaseUrl()): Promise<void> {
  const { db, sql, close } = createDb(url, { max: 1 });
  try {
    await sql.unsafe(readSql("pre.sql"));
    await migrate(db, { migrationsFolder: join(root, "drizzle") });
    await sql.unsafe(readSql("post.sql"));
  } finally {
    await close();
  }
}

/** Drops every object owned by the app schema. */
export async function migrateDown(url = databaseUrl()): Promise<void> {
  const { sql, close } = createDb(url, { max: 1 });
  try {
    await sql.unsafe(readSql("down.sql"));
  } finally {
    await close();
  }
}

/** Creates the database named in `url` if it does not exist (connects to the `postgres` maintenance db). */
export async function ensureDatabase(url = databaseUrl()): Promise<void> {
  const u = new URL(url);
  const name = u.pathname.replace(/^\//, "");
  u.pathname = "/postgres";
  const { sql, close } = createDb(u.toString(), { max: 1 });
  try {
    const rows = await sql`select 1 from pg_database where datname = ${name}`;
    if (!rows.length) await sql.unsafe(`create database "${name.replace(/"/g, "")}"`);
  } finally {
    await close();
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const cmd = process.argv[2] ?? "up";
  const run = async () => {
    const { loadEnv } = await import("@pw/runtime"); // reads repo-root .env (DATABASE_URL) without overriding exported vars
    loadEnv();
    await ensureDatabase();
    if (cmd === "down") await migrateDown();
    else if (cmd === "reset") {
      await migrateDown();
      await migrateUp();
    } else await migrateUp();
    console.log(`migrate ${cmd}: ok`);
  };
  run().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
