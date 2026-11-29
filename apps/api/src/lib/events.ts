import { randomUUID } from "node:crypto";
import { CHANNELS, EVENT_TYPES, STREAMS, type NotificationPayload, type PlayChangedPayload } from "@pw/contracts";
import { enqueueOutbox, makeEnvelope, notifications, type DbOrTx } from "@pw/db";

/**
 * Record a committed Play/Owner change. Call INSIDE the write transaction:
 *  - ev:play stream (durable; notify-worker sends Web Push for `notify`)
 *  - rt:user:{id} "play.changed" for every affected user (open screens refetch)
 *  - in-app notification rows + rt:user:{id} "user.notification" toasts for notify.userIds
 */
export async function emitPlay(tx: DbOrTx, input: Partial<PlayChangedPayload> & { kind: string; userIds: string[] }): Promise<void> {
  const payload: PlayChangedPayload = {
    kind: input.kind,
    userIds: [...new Set(input.userIds)],
    teamIds: input.teamIds ?? [],
    matchId: input.matchId ?? null,
    reservationId: input.reservationId ?? null,
    pitchId: input.pitchId ?? null,
    groupIds: input.groupIds ?? [],
    gameId: input.gameId ?? null,
    notify: input.notify ?? null,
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
