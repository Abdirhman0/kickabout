import { and, eq, inArray } from "drizzle-orm";
import type { Redis } from "ioredis";
import { EVENT_TYPES, STREAMS } from "@pw/contracts";
import { enqueueOutbox, fixtures, makeEnvelope, replayRuns, type Db } from "@pw/db";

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
  const stopped = await db.update(replayRuns).set({ status: "stopped", stoppedAt: now }).where(eq(replayRuns.status, "running")).returning({ id: replayRuns.id });
  await announceStopped(db, stopped.map((r) => r.id));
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
  await announceStopped(db, r.map((x) => x.id));
  return r.length > 0;
}

/**
 * A stopped run leaves its fixtures frozen mid-match (status 1H/2H…). Readers already hide them (`/fixtures/live` only
 * shows running runs), but the search index only changes on ev:fixture — so each of them gets a `fixture.replay_stopped`
 * envelope and the index-worker drops it from "Live now" (and clears isLive on its teams).
 */
async function announceStopped(db: Db, runIds: string[]): Promise<void> {
  if (!runIds.length) return;
  const rows = await db.select({ id: fixtures.id }).from(fixtures).where(inArray(fixtures.replayRunId, runIds));
  if (!rows.length) return;
  await db.transaction(async (tx) => {
    for (const f of rows)
      await enqueueOutbox(tx, makeEnvelope({ type: EVENT_TYPES.fixtureReplayStopped, source: "replay", entityId: f.id, seq: 0, payload: { fixtureId: f.id } }), [{ stream: STREAMS.fixture }]);
  });
}
