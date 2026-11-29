import { z } from "zod";

export const EventSource = z.enum(["live", "replay", "historic", "manual"]);
export type EventSource = z.infer<typeof EventSource>;

export const EventEnvelope = <T extends z.ZodTypeAny>(payload: T) =>
  z.object({
    id: z.string(), // ULID
    type: z.string(), // e.g. "fixture.updated"
    occurredAt: z.string(), // ISO-8601 UTC
    source: EventSource,
    entityId: z.string(),
    seq: z.number().int().nonnegative(),
    payload,
  });

export type EventEnvelope<T> = {
  id: string;
  type: string;
  occurredAt: string;
  source: EventSource;
  entityId: string;
  seq: number;
  payload: T;
};

/** Redis Streams (durable domain events). */
export const STREAMS = {
  fixture: "ev:fixture",
  goal: "ev:goal",
  entity: "ev:entity",
  sim: "ev:sim",
  play: "ev:play",
} as const;
export const STREAM_MAXLEN = 100_000;

/** Redis Pub/Sub channels (realtime fan-out). */
export const CHANNELS = {
  live: "rt:live",
  dev: "rt:dev",
  fixture: (id: string) => `rt:fixture:${id}`,
  user: (id: string) => `rt:user:${id}`,
} as const;

/** BullMQ queues (commands). */
export const QUEUES = {
  ingestManual: "ingest-manual",
  sim: "sim",
  indexRebuild: "index-rebuild",
  notifyPlay: "notify-play",
} as const;

/** Well-known event types. */
export const EVENT_TYPES = {
  fixtureUpdated: "fixture.updated",
  fixtureSummary: "fixture.summary",
  /** ev:fixture only: the fixture belongs to a replay run that was stopped (search drops it from "Live now"). */
  fixtureReplayStopped: "fixture.replay_stopped",
  goalScored: "goal.scored",
  goalEnriched: "goal.enriched",
  entityUpserted: "entity.upserted",
  entityDeleted: "entity.deleted",
  simClipUpdated: "sim.clip.updated",
  devBudget: "dev.budget",
  devAlert: "dev.alert",
  notification: "user.notification",
  playChanged: "play.changed",
} as const;
