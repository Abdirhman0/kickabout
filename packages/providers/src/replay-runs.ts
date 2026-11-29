import { and, eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import { replayRuns, type Db } from "@pw/db";

export const replayKeys = {
  fixtures: (runId: string) => `replay:fixtures:${runId}`,
  cursor: (runId: string) => `replay:cursor:${runId}`,
};

export const REPLAY_SPEEDS = [1, 6, 10, 60] as const;

/** Creates a replay run (stopping any running one — one replay at a time). Shared by api dev routes and ingest. */
export async function startReplayRun(
  db: Db,
  redis: Redis,
  o: { kind: "historical" | "recorded"; date: string; speed: number; fixtureIds?: number[]; now?: Date },
): Promise<string> {
  const now = o.now ?? new Date();
  await db.update(replayRuns).set({ status: "stopped", stoppedAt: now }).where(eq(replayRuns.status, "running"));
  const [run] = await db.insert(replayRuns).values({ kind: o.kind, sourceDate: o.date, speed: o.speed, startedAt: now, status: "running" }).returning();
  if (o.fixtureIds?.length) await redis.set(replayKeys.fixtures(run!.id), JSON.stringify(o.fixtureIds), "EX", 7 * 86400);
  return run!.id;
}

export async function stopReplayRun(db: Db, id: string, now = new Date()): Promise<boolean> {
  const r = await db
    .update(replayRuns)
    .set({ status: "stopped", stoppedAt: now })
    .where(and(eq(replayRuns.id, id), eq(replayRuns.status, "running")))
    .returning({ id: replayRuns.id });
  return r.length > 0;
}
