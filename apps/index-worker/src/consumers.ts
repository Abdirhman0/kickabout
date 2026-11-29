// Redis Streams consumers: ev:entity (upserts/deletes), ev:fixture (isLive), ev:play (pitches / amateur teams).
import { hostname } from "node:os";
import type { Redis } from "ioredis";
import type { Meilisearch } from "meilisearch";
import { EVENT_TYPES, STREAMS, type EventEnvelope } from "@pw/contracts";
import type { Sql } from "./docs.ts";
import { deleteEntity, syncEntity, syncFixture, toSearchType } from "./indexer.ts";
import { indexName } from "./meili.ts";

export const GROUP = "index-worker";
type Log = (msg: string, extra?: Record<string, unknown>) => void;

export async function ensureGroups(redis: Redis, streams: string[]) {
  for (const s of streams) {
    try {
      await redis.xgroup("CREATE", s, GROUP, "$", "MKSTREAM");
    } catch (e) {
      if (!String((e as Error).message).includes("BUSYGROUP")) throw e;
    }
  }
}

/** Applies one batch of envelopes; fixtures / entities are deduplicated within the batch. */
export async function handleBatch(sql: Sql, client: Meilisearch, batch: Array<{ stream: string; env: EventEnvelope<Record<string, unknown>> }>, uid = indexName(), log?: Log) {
  const fixtures = new Set<string>();
  const entities = new Map<string, { type: string; id: string; deleted: boolean }>();
  for (const { stream, env } of batch) {
    const p = (env.payload ?? {}) as Record<string, unknown>;
    if (stream === STREAMS.fixture) {
      const id = (typeof p.fixtureId === "string" && p.fixtureId) || (typeof p.id === "string" && p.id) || env.entityId;
      if (id) fixtures.add(id);
    } else if (stream === STREAMS.entity) {
      const type = typeof p.type === "string" ? p.type : null;
      const id = typeof p.id === "string" ? p.id : env.entityId;
      if (type && id) entities.set(`${type}:${id}`, { type, id, deleted: env.type === EVENT_TYPES.entityDeleted });
    } else if (stream === STREAMS.play) {
      for (const t of Array.isArray(p.teamIds) ? p.teamIds : []) if (typeof t === "string") entities.set(`am_team:${t}`, { type: "am_team", id: t, deleted: false });
      if (typeof p.pitchId === "string") entities.set(`pitch:${p.pitchId}`, { type: "pitch", id: p.pitchId, deleted: false });
    }
  }
  for (const f of fixtures) await syncFixture(sql, client, f, uid);
  for (const e of entities.values()) {
    const t = toSearchType(e.type);
    if (!t) {
      log?.("unknown entity type", { type: e.type });
      continue;
    }
    if (e.deleted) await deleteEntity(client, t, e.id, uid);
    else await syncEntity(sql, client, t, e.id, uid);
  }
  return { fixtures: fixtures.size, entities: entities.size };
}

export function startConsumers(sql: Sql, client: Meilisearch, redis: Redis, log: Log, opts: { uid?: string; blockMs?: number } = {}) {
  const streams = [STREAMS.entity, STREAMS.fixture, STREAMS.play];
  const consumer = `${hostname()}-${process.pid}`;
  let stopped = false;
  const loop = async () => {
    await ensureGroups(redis, streams);
    // first drain this consumer's pending (unacked) entries, then new ones
    let ids = streams.map(() => "0");
    while (!stopped) {
      try {
        const res = (await redis.xreadgroup("GROUP", GROUP, consumer, "COUNT", 200, "BLOCK", opts.blockMs ?? 5000, "STREAMS", ...streams, ...ids)) as
          | Array<[string, Array<[string, string[]]>]>
          | null;
        if (!res) {
          ids = streams.map(() => ">");
          continue;
        }
        const batch: Array<{ stream: string; env: EventEnvelope<Record<string, unknown>> }> = [];
        const acks: Array<[string, string]> = [];
        let empty = true;
        for (const [stream, entries] of res) {
          for (const [entryId, fields] of entries) {
            empty = false;
            acks.push([stream, entryId]);
            const i = fields.indexOf("envelope");
            if (i < 0) continue;
            try {
              batch.push({ stream, env: JSON.parse(fields[i + 1]!) });
            } catch {
              log("bad envelope", { stream, entryId });
            }
          }
        }
        if (empty) ids = streams.map(() => ">");
        if (batch.length) {
          const r = await handleBatch(sql, client, batch, opts.uid, log);
          log("indexed", { events: batch.length, ...r });
        }
        for (const [stream, entryId] of acks) await redis.xack(stream, GROUP, entryId);
      } catch (e) {
        if (stopped) break;
        log("consumer error", { error: (e as Error).message });
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  };
  const done = loop();
  return async () => {
    stopped = true;
    await done.catch(() => undefined);
  };
}
