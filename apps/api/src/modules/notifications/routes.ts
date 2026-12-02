// Notification centre: the signed-in user's notifications (newest first), unread count, mark one / all read.
// Rows are written by emitPlay / emitNotification (api) and the notify-worker (goals).
import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, isNull, lt } from "drizzle-orm";
import { EVENT_TYPES, NotificationPayload, NotificationsQuery, err, type NotificationDTO, type NotificationsPage } from "@pw/contracts";
import { notifications, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitUserEvent } from "../../lib/events.ts";
import { IdParam, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";

export async function unreadCount(db: DbOrTx, userId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(r?.n ?? 0);
}

function toDTO(r: typeof notifications.$inferSelect): NotificationDTO {
  const p = NotificationPayload.safeParse(r.payload);
  const base = p.success
    ? p.data
    : { id: r.id, kind: r.kind, titleKey: "notify:fallback.title", bodyKey: "notify:fallback.body", vars: {}, url: "/you", createdAt: r.createdAt.toISOString() };
  return { ...base, id: r.id, kind: r.kind, createdAt: r.createdAt.toISOString(), readAt: r.readAt?.toISOString() ?? null };
}

export default async function notificationRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  app.get("/notifications", async (req): Promise<NotificationsPage> => {
    const me = requireUser(req);
    const q = query(req, NotificationsQuery);
    const rows = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, me.id), q.before ? lt(notifications.createdAt, new Date(q.before)) : undefined, q.unread ? isNull(notifications.readAt) : undefined))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(q.limit + 1);
    const more = rows.length > q.limit;
    const items = rows.slice(0, q.limit).map(toDTO);
    return { items, unread: await unreadCount(db, me.id), nextBefore: more ? items[items.length - 1]!.createdAt : null };
  });

  app.get("/notifications/unread-count", async (req) => ({ unread: await unreadCount(db, requireUser(req).id) }));

  app.post("/notifications/:id/read", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return db.transaction(async (tx) => {
      const [r] = await tx.select({ id: notifications.id, readAt: notifications.readAt }).from(notifications).where(and(eq(notifications.id, id), eq(notifications.userId, me.id)));
      if (!r) throw err("NOT_FOUND", "Notification not found");
      if (!r.readAt) {
        await tx.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, id));
        await emitUserEvent(tx, EVENT_TYPES.notificationsRead, [me.id], { id });
      }
      return { id, unread: await unreadCount(tx, me.id) };
    });
  });

  app.post("/notifications/read-all", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    return db.transaction(async (tx) => {
      const done = await tx
        .update(notifications)
        .set({ readAt: new Date() })
        .where(and(eq(notifications.userId, me.id), isNull(notifications.readAt)))
        .returning({ id: notifications.id });
      if (done.length) await emitUserEvent(tx, EVENT_TYPES.notificationsRead, [me.id], { all: true });
      return { marked: done.length, unread: 0 };
    });
  });
}
