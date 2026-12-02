import { z } from "zod";

/**
 * In-app + push notification payload. Producers (api for Play, notify-worker for goals) write it to
 * `notifications` and publish to rt:user:{id} with type "user.notification".
 * `titleKey`/`bodyKey` are i18n keys in the "notify" namespace; `vars` are interpolation values.
 */
export const NotificationPayload = z.object({
  id: z.string().uuid(),
  kind: z.string(), // goal | challenge.received | challenge.accepted | challenge.declined | reservation.confirmed | reservation.declined | reservation.expired | slot.application | slot.accepted | availability.reminder
  titleKey: z.string(),
  bodyKey: z.string(),
  vars: z.record(z.string(), z.union([z.string(), z.number()])),
  url: z.string(),
  createdAt: z.string(),
});
export type NotificationPayload = z.infer<typeof NotificationPayload>;

/** ev:play stream payload — emitted by the api after every committed Play/Owner write. */
export const PlayChangedPayload = z.object({
  kind: z.string(), // e.g. "challenge.created", "reservation.confirmed", "availability.changed"
  userIds: z.array(z.string().uuid()), // users whose open screens must refresh
  teamIds: z.array(z.string().uuid()).default([]),
  matchId: z.string().uuid().nullable().default(null),
  reservationId: z.string().uuid().nullable().default(null),
  pitchId: z.string().uuid().nullable().default(null),
  /** v2 groups & games (additive): changed groups / game — the index-worker may upsert public ones (see docs/API_GROUPS_GAMES.md). */
  groupIds: z.array(z.string().uuid()).default([]),
  gameId: z.string().uuid().nullable().default(null),
  /** Optional notification to deliver (push + toast) to `notifyUserIds`. */
  notify: z
    .object({ userIds: z.array(z.string().uuid()), kind: z.string(), titleKey: z.string(), bodyKey: z.string(), vars: z.record(z.string(), z.union([z.string(), z.number()])), url: z.string() })
    .nullable()
    .default(null),
});
export type PlayChangedPayload = z.infer<typeof PlayChangedPayload>;

// ── notification centre ─────────────────────────────────────────────────────
export const NotificationsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  /** cursor: ISO createdAt of the last item of the previous page */
  before: z.string().datetime().optional(),
  unread: z.enum(["1", "true"]).optional(),
});
export type NotificationDTO = NotificationPayload & { readAt: string | null };
export type NotificationsPage = { items: NotificationDTO[]; unread: number; nextBefore: string | null };
