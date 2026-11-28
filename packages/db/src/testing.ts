import { randomBytes } from "node:crypto";
import { createDb, databaseUrl } from "./client.ts";
import { migrateUp } from "./migrate.ts";

/**
 * Creates a throwaway, fully migrated database for an integration test file.
 * Uses TEST_DATABASE_URL (or DATABASE_URL) as the server to connect to; the db name is replaced.
 */
export async function createTestDb(prefix = "pwtest") {
  const base = new URL(process.env.TEST_DATABASE_URL ?? databaseUrl());
  const name = `${prefix}_${randomBytes(4).toString("hex")}`;
  const admin = new URL(base.toString());
  admin.pathname = "/postgres";
  const a = createDb(admin.toString(), { max: 1 });
  await a.sql.unsafe(`create database "${name}"`);
  await a.close();
  const url = new URL(base.toString());
  url.pathname = `/${name}`;
  await migrateUp(url.toString());
  const handle = createDb(url.toString(), { max: 5 });
  return {
    ...handle,
    url: url.toString(),
    name,
    async drop() {
      await handle.close();
      const b = createDb(admin.toString(), { max: 1 });
      await b.sql.unsafe(`drop database if exists "${name}" with (force)`);
      await b.close();
    },
  };
}
export type TestDb = Awaited<ReturnType<typeof createTestDb>>;
