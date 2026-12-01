import { randomUUID } from "node:crypto";
import { CHANNELS, EVENT_TYPES, STREAMS, type NotificationPayload, type PlayChangedPayload } from "@pw/contracts";
import { enqueueOutbox, makeEnvelope, notifications, type DbOrTx } from "@pw/db";
import { allowedRecipients } from "./notify.ts";

/**
 * A notification that is not tied to a Play change (follows, clips, chat): in-app row + toast + Web Push (via the
 * ev:play stream, `play.changed` with this kind). Respects the per-kind preferences like emitPlay.
 */
export async function emitNotification(
  tx: DbOrTx,
  n: { kind: string; userIds: string[]; titleKey: string; bodyKey: string; vars: Record<string, string | number>; url: string; gameId?: string | null; groupIds?: string[] },
): Promise<void> {
  if (!n.userIds.length) return;
  const { gameId, groupIds, ...notify } = n;
  await emitPlay(tx, { kind: n.kind, userIds: [], gameId: gameId ?? null, groupIds: groupIds ?? [], notify });
}

/** Publishes a realtime-only event to each user's room (no stream, no notification row). */
export async function emitUserEvent(tx: DbOrTx, type: string, userIds: string[], payload: unknown): Promise<void> {
  const uniq = [...new Set(userIds)];
  if (!uniq.length) return;
  const env = makeEnvelope({ type, source: "manual", entityId: uniq[0]!, seq: 0, payload });
  await enqueueOutbox(tx, env, uniq.map((u) => ({ channel: CHANNELS.user(u) })));
}

/**
 * Record a committed Play/Owner change. Call INSIDE the write transaction:
 *  - ev:play stream (durable; notify-worker sends Web Push for `notify`)
 *  - rt:user:{id} "play.changed" for every affected user (open screens refetch)
 *  - in-app notification rows + rt:user:{id} "user.notification" toasts for notify.userIds
 */
export async function emitPlay(tx: DbOrTx, input: Partial<PlayChangedPayload> & { kind: string; userIds: string[] }): Promise<void> {
  // per-kind notification preferences (in-app and push): drop recipients who switched this kind off
  let notify = input.notify ?? null;
  if (notify) {
    const userIds = await allowedRecipients(tx, notify.kind, notify.userIds);
    notify = userIds.length ? { ...notify, userIds } : null;
  }
  const payload: PlayChangedPayload = {
    kind: input.kind,
    userIds: [...new Set(input.userIds)],
    teamIds: input.teamIds ?? [],
    matchId: input.matchId ?? null,
    reservationId: input.reservationId ?? null,
    pitchId: input.pitchId ?? null,
    groupIds: input.groupIds ?? [],
    gameId: input.gameId ?? null,
    notify,
  };
  const entityId = payload.gameId ?? payload.matchId ?? payload.reservationId ?? payload.teamIds[0] ?? payload.groupIds[0] ?? payload.pitchId ?? payload.userIds[0] ?? "play";
  const env = makeEnvelope({ type: EVENT_TYPES.playChanged, source: "manual", entityId, seq: 0, payload });
  await enqueueOutbox(tx, env, [{ stream: STREAMS.play }, ...payload.userIds.map((u) => ({ channel: CHANNELS.user(u) }))]);

  if (payload.notify) {
    const n = payload.notify;
    for (const userId of new Set(n.userIds)) {
      const note: NotificationPayload = {
        id: randomUUID(),
        kind: n.kind,
        titleKey: n.titleKey,
        bodyKey: n.bodyKey,
        vars: n.vars,
        url: n.url,
        createdAt: new Date().toISOString(),
      };
      await tx.insert(notifications).values({ id: note.id, userId, kind: n.kind, payload: note });
      const ne = makeEnvelope({ type: EVENT_TYPES.notification, source: "manual", entityId: userId, seq: 0, payload: note });
      await enqueueOutbox(tx, ne, [{ channel: CHANNELS.user(userId) }]);
    }
  }
}
