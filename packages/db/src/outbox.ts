import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { ulid } from "ulid";
import type { Redis } from "ioredis";
import { STREAM_MAXLEN, type EventEnvelope, type EventSource } from "@pw/contracts";
import { fixtures, outbox } from "./schema/index.ts";
import type { Db, DbOrTx } from "./client.ts";

export type OutboxTarget = { stream?: string | null; channel?: string | null };

export function makeEnvelope<T>(args: {
  type: string;
  source: EventSource;
  entityId: string;
  seq: number;
  payload: T;
  occurredAt?: Date;
}): EventEnvelope<T> {
  return {
    id: ulid(),
    type: args.type,
    occurredAt: (args.occurredAt ?? new Date()).toISOString(),
    source: args.source,
    entityId: args.entityId,
    seq: args.seq,
    payload: args.payload,
  };
}

/** Insert outbox rows (call inside the same transaction as the state change). */
export async function enqueueOutbox(tx: DbOrTx, envelope: EventEnvelope<unknown>, targets: OutboxTarget[]): Promise<void> {
  if (!targets.length) return;
  await tx.insert(outbox).values(targets.map((t) => ({ stream: t.stream ?? null, channel: t.channel ?? null, envelope })));
}

/** Atomically increments fixtures.seq and returns the new value. Must run inside the writing transaction. */
export async function bumpFixtureSeq(tx: DbOrTx, fixtureId: string): Promise<number> {
  const rows = await tx
    .update(fixtures)
    .set({ seq: sql`${fixtures.seq} + 1`, updatedAt: new Date() })
    .where(eq(fixtures.id, fixtureId))
    .returning({ seq: fixtures.seq });
  const row = rows[0];
  if (!row) throw new Error(`fixture ${fixtureId} not found`);
  return row.seq;
}

/** Publishes pending outbox rows in id order. Returns the number published. */
export async function publishOutboxBatch(db: Db, redis: Redis, limit = 200): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(isNull(outbox.publishedAt))
      .orderBy(asc(outbox.id))
      .limit(limit)
      .for("update", { skipLocked: true });
    if (!rows.length) return 0;
    const pipe = redis.multi();
    for (const r of rows) {
      const json = JSON.stringify(r.envelope);
      if (r.stream) pipe.xadd(r.stream, "MAXLEN", "~", String(STREAM_MAXLEN), "*", "envelope", json);
      if (r.channel) pipe.publish(r.channel, json);
    }
    await pipe.exec();
    await tx.update(outbox).set({ publishedAt: new Date() }).where(inArray(outbox.id, rows.map((r) => r.id)));
    return rows.length;
  });
}

/** Starts a publisher loop (poll every `intervalMs`, default 250 ms). Returns a stop function. */
export function startOutboxPublisher(db: Db, redis: Redis, opts: { intervalMs?: number; onError?: (e: unknown) => void } = {}) {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  const tick = async () => {
    if (stopped) return;
    try {
      let n: number;
      do n = await publishOutboxBatch(db, redis);
      while (n > 0 && !stopped);
    } catch (e) {
      opts.onError?.(e);
    }
    if (!stopped) timer = setTimeout(tick, opts.intervalMs ?? 250);
  };
  timer = setTimeout(tick, 0);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
