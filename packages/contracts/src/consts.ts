// Zod-free constants. Safe to import from the browser's initial bundle (`@pw/contracts/consts`) without pulling in zod.
import type { FixtureStatus } from "./live.ts";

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
  /** rt:user only: the user read one or all notifications (other tabs refresh the bell). */
  notificationsRead: "user.notifications_read",
  /** rt:user only: a new chat message in a game/group chat the user can read (open chats refetch). */
  chatMessage: "chat.message",
  playChanged: "play.changed",
} as const;

export const LIVE_STATUSES: readonly FixtureStatus[] = ["1H", "HT", "2H", "ET", "BT", "P", "SUSP", "INT", "LIVE"];
export const FINISHED_STATUSES: readonly FixtureStatus[] = ["FT", "AET", "PEN", "AWD", "WO"];

/** Preference (Me.prefs key) that gates each notification kind, in-app and push. Kinds not listed fall back to `playUpdates` for push. */
export const NOTIFY_PREF_BY_KIND = {
  "user.followed": "follows",
  "clip.public": "clips",
  "game.waitlistPromoted": "gameSpots",
  "game.requestApproved": "gameSpots",
  "game.startingSoon": "gameStarting",
  "chat.messages": "chat",
  "game.rsvp": "weeklyRsvp",
} as const satisfies Record<string, "follows" | "clips" | "gameSpots" | "gameStarting" | "chat" | "weeklyRsvp">;
export type NotifyPrefKey = (typeof NOTIFY_PREF_BY_KIND)[keyof typeof NOTIFY_PREF_BY_KIND];
export const notifyPrefOf = (kind: string): NotifyPrefKey | null => (NOTIFY_PREF_BY_KIND as Record<string, NotifyPrefKey>)[kind] ?? null;
