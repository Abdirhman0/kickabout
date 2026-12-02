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

export { STREAMS, STREAM_MAXLEN, CHANNELS, QUEUES, EVENT_TYPES, NOTIFY_PREF_BY_KIND, notifyPrefOf, type NotifyPrefKey } from "./consts.ts";
