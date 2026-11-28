import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { WebSocketServer, type WebSocket } from "ws";
import { and, count, eq, isNull } from "drizzle-orm";
import {
  ClientMessage, SESSION_COOKIE, WS_HEARTBEAT_MS, WS_IDLE_TIMEOUT_MS, WS_MAX_ROOMS, type ServerMessage,
} from "@pw/contracts";
import { lookupSessionUser, notifications, readCookie, type Db, type SessionUser } from "@pw/db";
import { buildBudgetStatus, budgetConfigFromEnv, Ledger } from "@pw/providers";
import { fixtureDetail, liveSummaries } from "@pw/providers/readmodel";
import { addHealthRoutes, checks, type Logger } from "@pw/runtime";

type Client = {
  ws: WebSocket;
  user: SessionUser | null;
  rooms: Set<string>;
  /** rooms whose snapshot is still being built → buffer events (delivered right after the snapshot) */
  pending: Map<string, unknown[]>;
  lastSeen: number;
};

export type GatewayOptions = {
  db: Db;
  /** Command connection (snapshots that need Redis, readiness). */
  redis: Redis;
  /** Dedicated subscriber connection (Pub/Sub mode). */
  sub: Redis;
  log: Logger;
  heartbeatMs?: number;
  idleTimeoutMs?: number;
  useRealCrests?: boolean;
  providerConfigured?: boolean;
};

/** Internal key for a room: user rooms are per-user ("user:{uid}"), others as named. */
const roomKey = (room: string, user: SessionUser | null) => (room === "user" ? `user:${user?.id}` : room);

/**
 * Realtime gateway (§8.6). Stateless: every instance subscribes to the same Redis Pub/Sub channels and fans out to its
 * own sockets, so N instances behind a round-robin proxy all deliver the same events (no sticky sessions).
 */
export async function createGateway(o: GatewayOptions): Promise<{ app: FastifyInstance; stats: () => { sockets: number; rooms: number }; close: () => Promise<void> }> {
  const heartbeatMs = o.heartbeatMs ?? WS_HEARTBEAT_MS;
  const idleMs = o.idleTimeoutMs ?? WS_IDLE_TIMEOUT_MS;
  const ledger = new Ledger(o.db, budgetConfigFromEnv());
  const rooms = new Map<string, Set<Client>>();
  const clients = new Set<Client>();
  const app = Fastify({ logger: false });
  addHealthRoutes(app, { postgres: async () => void (await o.db.execute("select 1")), redis: checks.redis(o.redis), pubsub: async () => {
    if (o.sub.status !== "ready") throw new Error(`subscriber ${o.sub.status}`);
  } });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  const send = (c: Client, m: ServerMessage) => {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m));
  };

  const deliver = (key: string, room: string, envelope: unknown) => {
    const set = rooms.get(key);
    if (!set) return;
    for (const c of set) {
      const buf = c.pending.get(room);
      if (buf) buf.push(envelope);
      else send(c, { op: "event", room, envelope });
    }
  };

  // Redis Pub/Sub → rooms
  await o.sub.subscribe("rt:live", "rt:dev");
  await o.sub.psubscribe("rt:fixture:*", "rt:user:*");
  const onMessage = (channel: string, message: string) => {
    let envelope: unknown;
    try {
      envelope = JSON.parse(message);
    } catch {
      return;
    }
    if (channel === "rt:live") deliver("live", "live", envelope);
    else if (channel === "rt:dev") deliver("dev", "dev", envelope);
    else if (channel.startsWith("rt:fixture:")) {
      const room = `fixture:${channel.slice("rt:fixture:".length)}`;
      deliver(room, room, envelope);
    } else if (channel.startsWith("rt:user:")) deliver(`user:${channel.slice("rt:user:".length)}`, "user", envelope);
  };
  o.sub.on("message", onMessage);
  o.sub.on("pmessage", (_p: string, channel: string, message: string) => onMessage(channel, message));

  async function snapshot(room: string, user: SessionUser | null): Promise<unknown> {
    if (room === "live") return liveSummaries(o.db, { useRealCrests: o.useRealCrests });
    if (room.startsWith("fixture:")) return fixtureDetail(o.db, room.slice(8), { useRealCrests: o.useRealCrests });
    if (room === "user") {
      const [r] = await o.db
        .select({ n: count() })
        .from(notifications)
        .where(and(eq(notifications.userId, user!.id), isNull(notifications.readAt)));
      return { userId: user!.id, unreadNotifications: r?.n ?? 0 };
    }
    return buildBudgetStatus(o.db, o.redis, ledger, o.providerConfigured ?? false);
  }

  async function subscribe(c: Client, room: string) {
    if ((room === "user" || room === "dev") && !c.user) return send(c, { op: "error", code: "UNAUTHENTICATED", message: `room ${room} requires login` });
    if (room === "dev" && c.user?.role !== "admin") return send(c, { op: "error", code: "FORBIDDEN", message: "dev room requires admin" });
    const key = roomKey(room, c.user);
    if (!c.rooms.has(key) && c.rooms.size >= WS_MAX_ROOMS) return send(c, { op: "error", code: "ROOM_LIMIT", message: `max ${WS_MAX_ROOMS} rooms per socket` });
    c.rooms.add(key);
    let set = rooms.get(key);
    if (!set) rooms.set(key, (set = new Set()));
    set.add(c);
    c.pending.set(room, []);
    try {
      const data = await snapshot(room, c.user);
      if (room.startsWith("fixture:") && data === null) {
        send(c, { op: "error", code: "NOT_FOUND", message: `fixture ${room.slice(8)} not found` });
        unsubscribe(c, room);
        return;
      }
      send(c, { op: "snapshot", room, data });
    } catch (e) {
      o.log.error("snapshot failed", { room, e: String(e) });
      send(c, { op: "error", code: "INTERNAL", message: "snapshot failed" });
    } finally {
      const buf = c.pending.get(room) ?? [];
      c.pending.delete(room);
      for (const envelope of buf) send(c, { op: "event", room, envelope });
    }
  }

  function unsubscribe(c: Client, room: string) {
    const key = roomKey(room, c.user);
    c.rooms.delete(key);
    c.pending.delete(room);
    const set = rooms.get(key);
    set?.delete(c);
    if (set && !set.size) rooms.delete(key);
  }

  function drop(c: Client) {
    for (const key of c.rooms) {
      const set = rooms.get(key);
      set?.delete(c);
      if (set && !set.size) rooms.delete(key);
    }
    c.rooms.clear();
    clients.delete(c);
  }

  wss.on("connection", (ws: WebSocket, _req: IncomingMessage, user: SessionUser | null) => {
    const c: Client = { ws, user, rooms: new Set(), pending: new Map(), lastSeen: Date.now() };
    clients.add(c);
    ws.on("pong", () => (c.lastSeen = Date.now()));
    ws.on("message", (raw) => {
      c.lastSeen = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        return send(c, { op: "error", code: "BAD_REQUEST", message: "invalid JSON" });
      }
      const r = ClientMessage.safeParse(parsed);
      if (!r.success) return send(c, { op: "error", code: "BAD_REQUEST", message: "invalid message" });
      const m = r.data;
      if (m.op === "ping") return send(c, { op: "pong" });
      if (m.op === "sub") void subscribe(c, m.room);
      else unsubscribe(c, m.room);
    });
    ws.on("close", () => drop(c));
    ws.on("error", () => drop(c));
  });

  // heartbeat: ping every 25 s; drop sockets silent for 60 s
  const hb = setInterval(() => {
    const now = Date.now();
    for (const c of clients) {
      if (now - c.lastSeen > idleMs) {
        c.ws.terminate();
        drop(c);
      } else if (c.ws.readyState === c.ws.OPEN) c.ws.ping();
    }
  }, heartbeatMs);

  app.server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? "/").split("?")[0]!;
    if (path !== "/" && !path.startsWith("/ws")) {
      socket.destroy();
      return;
    }
    lookupSessionUser(o.db, readCookie(req.headers.cookie, SESSION_COOKIE))
      .then((found) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req, found?.user ?? null)))
      .catch(() => socket.destroy());
  });

  return {
    app,
    stats: () => ({ sockets: clients.size, rooms: rooms.size }),
    async close() {
      clearInterval(hb);
      for (const c of clients) c.ws.terminate();
      wss.close();
      await app.close();
    },
  };
}
