// Game & group chat: read (marks the room read), post (rate limited, ≤ 1000 chars, text only), delete (author,
// organizers/coaches, admins), report via POST /reports { targetType: "message" } → admin Reports queue.
// Realtime: every reader's rt:user room gets "chat.message"; clients also poll every 5 s while the chat is open.
// New messages are notified in batches by the chat.notify job (one notification per unread streak, not per message).
import type { FastifyInstance } from "fastify";
import { and, desc, eq, gt, isNull, lt, ne, sql, type SQL } from "drizzle-orm";
import {
  CHAT_RATE_PER_MIN, ChatMessageParams, ChatQuery, ChatRoomParams, EVENT_TYPES, SendChatBody, chatRoomKey, err,
  type ChatMessageDTO, type ChatPage, type ChatRoomKind,
} from "@pw/contracts";
import { chatMessages, chatReads, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitNotification, emitUserEvent } from "../../lib/events.ts";
import { body, params, query } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { userRefs } from "../groups/service.ts";
import type { Job } from "../index.ts";
import { chatAudience, chatRoom, requireChatRoom, type ChatRoom } from "./service.ts";

type Row = typeof chatMessages.$inferSelect;
const roomWhere = (kind: ChatRoomKind, id: string): SQL => (kind === "game" ? eq(chatMessages.gameId, id) : eq(chatMessages.groupId, id));

async function toDTOs(db: DbOrTx, rows: Row[], viewerId: string, room: ChatRoom): Promise<ChatMessageDTO[]> {
  const refs = await userRefs(db, rows.map((r) => r.userId));
  return rows.map((r) => {
    const deleted = !!r.deletedAt;
    return {
      id: r.id,
      author: r.userId ? refs.get(r.userId) ?? null : null,
      body: deleted ? "" : r.body,
      createdAt: r.createdAt.toISOString(),
      deleted,
      mine: r.userId === viewerId,
      canDelete: !deleted && (r.userId === viewerId || room.canModerate),
    };
  });
}

async function markRead(db: DbOrTx, userId: string, room: string, at: Date) {
  await db
    .insert(chatReads)
    .values({ userId, room, lastReadAt: at })
    .onConflictDoUpdate({ target: [chatReads.userId, chatReads.room], set: { lastReadAt: sql`greatest(${chatReads.lastReadAt}, ${at.toISOString()}::timestamptz)` } });
}

export default async function chatRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  app.get("/chats/:kind/:id/messages", async (req): Promise<ChatPage> => {
    const me = requireUser(req);
    const p = params(req, ChatRoomParams);
    const q = query(req, ChatQuery);
    const room = await requireChatRoom(db, p.kind, p.id, me.id);
    const key = chatRoomKey(p.kind, p.id);
    const visible = and(roomWhere(p.kind, p.id), room.canModerate ? undefined : eq(chatMessages.hidden, false));
    const rows = await db
      .select()
      .from(chatMessages)
      .where(and(visible, q.after ? sql`date_trunc('milliseconds', ${chatMessages.createdAt}) > ${q.after}::timestamptz` : undefined, q.before ? lt(chatMessages.createdAt, new Date(q.before)) : undefined))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(q.limit + 1);
    const more = rows.length > q.limit;
    const page = rows.slice(0, q.limit).reverse();
    const [read] = await db.select().from(chatReads).where(and(eq(chatReads.userId, me.id), eq(chatReads.room, key)));
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(chatMessages)
      .where(and(visible, isNull(chatMessages.deletedAt), ne(chatMessages.userId, me.id), read?.lastReadAt ? gt(chatMessages.createdAt, read.lastReadAt) : undefined));
    if (!q.before) await markRead(db, me.id, key, new Date());
    return {
      room: { kind: p.kind, id: p.id, title: room.title },
      items: await toDTOs(db, page, me.id, room),
      canPost: room.canPost,
      canModerate: room.canModerate,
      olderBefore: more && page.length ? page[0]!.createdAt.toISOString() : null,
      unread: Number(n),
    };
  });

  app.post("/chats/:kind/:id/messages", async (req, reply) => {
    const me = requireUser(req);
    const p = params(req, ChatRoomParams);
    const b = body(req, SendChatBody);
    const room = await requireChatRoom(db, p.kind, p.id, me.id);
    if (!room.canPost) throw err("FORBIDDEN", "You cannot post in this chat");
    // per-user flood limit across all rooms (fixed 1-minute window)
    const rl = `chat:rl:${me.id}:${Math.floor(Date.now() / 60_000)}`;
    const used = await deps.redis.incr(rl);
    if (used === 1) await deps.redis.expire(rl, 70);
    if (used > CHAT_RATE_PER_MIN) throw err("RATE_LIMITED", "You are sending messages too fast");
    const row = await db.transaction(async (tx) => {
      const [m] = await tx
        .insert(chatMessages)
        .values({ gameId: p.kind === "game" ? p.id : null, groupId: p.kind === "group" ? p.id : null, userId: me.id, body: b.body })
        .returning();
      await markRead(tx, me.id, chatRoomKey(p.kind, p.id), m!.createdAt);
      await emitUserEvent(tx, EVENT_TYPES.chatMessage, await chatAudience(tx, p.kind, p.id), { kind: p.kind, id: p.id, messageId: m!.id });
      return m!;
    });
    return reply.code(201).send((await toDTOs(db, [row], me.id, room))[0]);
  });

  app.delete("/chats/:kind/:id/messages/:messageId", async (req) => {
    const me = requireUser(req);
    const p = params(req, ChatMessageParams);
    const room = await requireChatRoom(db, p.kind, p.id, me.id);
    return db.transaction(async (tx) => {
      const [m] = await tx.select().from(chatMessages).where(and(eq(chatMessages.id, p.messageId), roomWhere(p.kind, p.id))).for("update");
      if (!m || (m.hidden && !room.canModerate)) throw err("NOT_FOUND", "Message not found");
      if (m.userId !== me.id && !room.canModerate) throw err("FORBIDDEN", "Only the author, organizers, coaches and admins can delete messages");
      if (!m.deletedAt) {
        await tx.update(chatMessages).set({ deletedAt: new Date(), deletedBy: me.id }).where(eq(chatMessages.id, m.id));
        await emitUserEvent(tx, EVENT_TYPES.chatMessage, await chatAudience(tx, p.kind, p.id), { kind: p.kind, id: p.id, messageId: m.id, deleted: true });
      }
      return { deleted: true, id: m.id };
    });
  });

  app.post("/chats/:kind/:id/read", async (req) => {
    const me = requireUser(req);
    const p = params(req, ChatRoomParams);
    await requireChatRoom(db, p.kind, p.id, me.id);
    await markRead(db, me.id, chatRoomKey(p.kind, p.id), new Date());
    return { read: true };
  });
}

/** A burst is notified once its first unread message is this old (lets a conversation settle into one notification). */
export const CHAT_BATCH_DELAY_MS = 60_000;
/** Rooms with activity in this window are looked at by the job. */
const ACTIVE_WINDOW_MS = 24 * 3600e3;

/**
 * Batched "new messages" notifications: for each active room and each reader with unread messages from others, one
 * notification per unread streak — sent again only after the reader has opened the chat since the last one.
 * Returns the number of notifications sent.
 */
export async function notifyChatMessages(deps: Deps, now = new Date()): Promise<number> {
  const { db } = deps;
  const since = new Date(now.getTime() - ACTIVE_WINDOW_MS);
  const rooms = await db
    .selectDistinct({ gameId: chatMessages.gameId, groupId: chatMessages.groupId })
    .from(chatMessages)
    .where(and(gt(chatMessages.createdAt, since), isNull(chatMessages.deletedAt), eq(chatMessages.hidden, false)));
  let sent = 0;
  for (const r of rooms) {
    const kind: ChatRoomKind = r.gameId ? "game" : "group";
    const id = (r.gameId ?? r.groupId)!;
    const key = chatRoomKey(kind, id);
    const audience = await chatAudience(db, kind, id);
    if (!audience.length) continue;
    const reads = new Map((await db.select().from(chatReads).where(eq(chatReads.room, key))).map((x) => [x.userId, x]));
    for (const userId of audience) {
      const read = reads.get(userId);
      // already told about this streak and not back in the chat since
      if (read?.lastNotifiedAt && (!read.lastReadAt || read.lastNotifiedAt >= read.lastReadAt)) continue;
      const from = read?.lastReadAt && read.lastReadAt > since ? read.lastReadAt : since;
      const [u] = await db
        .select({ n: sql<number>`count(*)::int`, first: sql<string | null>`min(${chatMessages.createdAt})`, last: sql<string | null>`max(${chatMessages.createdAt})` })
        .from(chatMessages)
        .where(and(roomWhere(kind, id), gt(chatMessages.createdAt, from), isNull(chatMessages.deletedAt), eq(chatMessages.hidden, false), ne(chatMessages.userId, userId)));
      const count = Number(u?.n ?? 0);
      if (!count || !u?.first || new Date(u.first).getTime() > now.getTime() - CHAT_BATCH_DELAY_MS) continue;
      // "notified up to" the newest message included: opening the chat afterwards moves lastReadAt past it
      const upTo = new Date(u.last ?? u.first);
      await db.transaction(async (tx) => {
        const room = await chatRoom(tx, kind, id, userId);
        if (!room.canRead) return;
        await tx
          .insert(chatReads)
          .values({ userId, room: key, lastNotifiedAt: upTo })
          .onConflictDoUpdate({ target: [chatReads.userId, chatReads.room], set: { lastNotifiedAt: upTo } });
        await emitNotification(tx, {
          kind: "chat.messages", userIds: [userId], titleKey: "notify:chat.title", bodyKey: "notify:chat.body",
          vars: { room: room.title, count }, url: room.url, gameId: kind === "game" ? id : null, groupIds: room.groupIds,
        });
      });
      sent++;
    }
  }
  return sent;
}

export const chatJobs: Job[] = [{ name: "chat.notify", everyMs: 60_000, run: async (deps) => void (await notifyChatMessages(deps)) }];

