import { eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { appSettings, type DbOrTx } from "@pw/db";

export const HIDE_DEMO_KEY = "hide_demo";

/** Operator switch "Hide demo content": when on, is_demo rows are left out of every public list, map and search. */
export async function hideDemo(db: DbOrTx): Promise<boolean> {
  const [r] = await db.select({ v: appSettings.value }).from(appSettings).where(eq(appSettings.key, HIDE_DEMO_KEY));
  return r?.v === true;
}

export async function setHideDemo(db: DbOrTx, value: boolean, by: string): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key: HIDE_DEMO_KEY, value, updatedBy: by })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: by, updatedAt: new Date() } });
}

/** `and(...)` fragment: excludes demo rows of `col` (an is_demo column) when the switch is on. */
export const notDemo = (hide: boolean, col: AnyColumn | SQL): SQL | undefined => (hide ? sql`not ${col}` : undefined);
