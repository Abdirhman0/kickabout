import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { Redis } from "ioredis";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { fixtures, hashSessionToken, leagues, sessions, teams, users } from "@pw/db";
import { createRedis } from "@pw/runtime";
import { createGateway } from "../src/gateway.ts";

const silent = { info: () => {}, warn: () => {}, error: () => {} };
const REDIS = (process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, "");

type Gw = Awaited<ReturnType<typeof createGateway>> & { url: string; sub: Redis; redis: Redis };
let t: TestDb;
let pub: Redis;
const gws: Gw[] = [];
let fixtureId = "";
const cookies: Record<string, string> = {};
let userId = "";

async function startGw(o: { heartbeatMs?: number; idleTimeoutMs?: number } = {}): Promise<Gw> {
  const redis = createRedis(REDIS, { db: 18 });
  const sub = createRedis(REDIS, { db: 18 });
  const gw = await createGateway({ db: t.db, redis, sub, log: silent, ...o });
  await gw.app.listen({ port: 0, host: "127.0.0.1" });
  const addr = gw.app.server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const g = { ...gw, url: `ws://127.0.0.1:${port}/ws`, sub, redis };
  gws.push(g);
  return g;
}

/** A test client that collects messages and lets us await a predicate. */
function connect(url: string, cookie?: string, opts: { autoPong?: boolean } = {}) {
  const ws = new WebSocket(url, { headers: cookie ? { cookie } : {}, autoPong: opts.autoPong ?? true });
  const msgs: Record<string, unknown>[] = [];
  const waiters: { pred: (m: Record<string, unknown>) => boolean; res: (m: Record<string, unknown>) => void }[] = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as Record<string, unknown>;
    msgs.push(m);
    for (const w of [...waiters]) if (w.pred(m)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.res(m);
    }
  });
  const open = new Promise<void>((r, j) => {
    ws.once("open", () => r());
    ws.once("error", j);
  });
  return {
    ws,
    msgs,
    open,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next(pred: (m: Record<string, unknown>) => boolean, ms = 3000): Promise<Record<string, unknown>> {
      const hit = msgs.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((res, rej) => {
        const w = { pred, res };
        waiters.push(w);
        setTimeout(() => rej(new Error(`timeout waiting; got ${JSON.stringify(msgs).slice(0, 400)}`)), ms);
      });
    },
  };
}

beforeAll(async () => {
  t = await createTestDb("pwrt");
  pub = createRedis(REDIS, { db: 18 });
  const [lg] = await t.db.insert(leagues).values({ name: "Test League" }).returning();
  const [h] = await t.db.insert(teams).values({ name: "Home FC", shortName: "HOM" }).returning();
  const [a] = await t.db.insert(teams).values({ name: "Away FC", shortName: "AWY" }).returning();
  const rows = await t.db
    .insert(fixtures)
    .values(
      Array.from({ length: 52 }, (_, i) => ({
        afFixtureId: 900000 + i, source: "live" as const, leagueId: lg!.id, season: 2026, kickoffUtc: new Date(), status: "1H" as const,
        elapsed: 10, homeTeamId: h!.id, awayTeamId: a!.id, homeGoals: 0, awayGoals: 0, seq: 3,
      })),
    )
    .returning();
  fixtureId = rows[0]!.id;
  for (const role of ["player", "admin"] as const) {
    const [u] = await t.db.insert(users).values({ email: `${role}@rt.test`, passwordHash: "x", displayName: role, role }).returning();
    const token = randomBytes(32).toString("base64url");
    await t.db.insert(sessions).values({ id: hashSessionToken(token), userId: u!.id, expiresAt: new Date(Date.now() + 3600e3) });
    cookies[role] = `pw_session=${token}`;
    if (role === "player") userId = u!.id;
  }
});
afterAll(async () => {
  for (const g of gws) {
    await g.close();
    g.sub.disconnect();
    g.redis.disconnect();
  }
  pub.disconnect();
  await t.drop();
});

describe("realtime gateway (§8.6)", () => {
  it("two instances both deliver the same rt:live / rt:fixture events (stateless fan-out)", async () => {
    const [g1, g2] = [await startGw(), await startGw()];
    const c1 = connect(g1.url);
    const c2 = connect(g2.url);
    await Promise.all([c1.open, c2.open]);
    for (const c of [c1, c2]) {
      c.send({ op: "sub", room: "live" });
      c.send({ op: "sub", room: `fixture:${fixtureId}` });
    }
    const snaps = await Promise.all([c1, c2].map((c) => c.next((m) => m.op === "snapshot" && m.room === "live")));
    expect((snaps[0]!.data as unknown[]).length).toBe(52);
    const det = await c1.next((m) => m.op === "snapshot" && m.room === `fixture:${fixtureId}`);
    expect(det.data).toMatchObject({ id: fixtureId, seq: 3, home: { shortName: "HOM" }, events: [] });

    const env = { id: randomUUID(), type: "goal.scored", source: "live", entityId: fixtureId, seq: 4, occurredAt: new Date().toISOString(), payload: { homeGoals: 1 } };
    await pub.publish("rt:live", JSON.stringify(env));
    await pub.publish(`rt:fixture:${fixtureId}`, JSON.stringify(env));
    for (const c of [c1, c2]) {
      const live = await c.next((m) => m.op === "event" && m.room === "live");
      const fx = await c.next((m) => m.op === "event" && m.room === `fixture:${fixtureId}`);
      expect(live.envelope).toEqual(env);
      expect(fx.envelope).toEqual(env);
    }
    // unsubscribe stops delivery
    c1.send({ op: "unsub", room: "live" });
    await new Promise((r) => setTimeout(r, 100));
    await pub.publish("rt:live", JSON.stringify({ ...env, seq: 5 }));
    await c2.next((m) => m.op === "event" && (m.envelope as { seq: number }).seq === 5);
    expect(c1.msgs.some((m) => m.op === "event" && m.room === "live" && (m.envelope as { seq: number }).seq === 5)).toBe(false);
    c1.ws.close();
    c2.ws.close();
  });

  it("ping → pong; invalid messages rejected", async () => {
    const c = connect(gws[0]!.url);
    await c.open;
    c.send({ op: "ping" });
    await c.next((m) => m.op === "pong");
    c.send({ op: "sub", room: "nope" });
    expect(await c.next((m) => m.op === "error")).toMatchObject({ code: "BAD_REQUEST" });
    c.ws.close();
  });

  it("user/dev rooms need auth (+admin for dev); user room delivers rt:user:{id}", async () => {
    const anon = connect(gws[0]!.url);
    await anon.open;
    anon.send({ op: "sub", room: "user" });
    expect(await anon.next((m) => m.op === "error")).toMatchObject({ code: "UNAUTHENTICATED" });
    anon.ws.close();

    const player = connect(gws[1]!.url, cookies.player);
    await player.open;
    player.send({ op: "sub", room: "user" });
    expect(await player.next((m) => m.op === "snapshot" && m.room === "user")).toMatchObject({ data: { userId, unreadNotifications: 0 } });
    player.send({ op: "sub", room: "dev" });
    expect(await player.next((m) => m.op === "error")).toMatchObject({ code: "FORBIDDEN" });
    const note = { id: randomUUID(), type: "user.notification", source: "live", entityId: userId, seq: 0, occurredAt: new Date().toISOString(), payload: { kind: "goal" } };
    await pub.publish(`rt:user:${userId}`, JSON.stringify(note));
    await pub.publish(`rt:user:${randomUUID()}`, JSON.stringify({ ...note, id: "other" }));
    expect((await player.next((m) => m.op === "event" && m.room === "user")).envelope).toEqual(note);
    await new Promise((r) => setTimeout(r, 100));
    expect(player.msgs.filter((m) => m.op === "event")).toHaveLength(1);
    player.ws.close();

    const admin = connect(gws[0]!.url, cookies.admin);
    await admin.open;
    admin.send({ op: "sub", room: "dev" });
    const dev = await admin.next((m) => m.op === "snapshot" && m.room === "dev");
    expect(dev.data).toMatchObject({ totalLimit: 100, providerConfigured: false });
    admin.ws.close();
  });

  it("max 50 rooms per socket", { timeout: 20_000 }, async () => {
    const all = await t.db.select({ id: fixtures.id }).from(fixtures);
    const c = connect(gws[0]!.url);
    await c.open;
    c.send({ op: "sub", room: "live" });
    for (const f of all.slice(0, 50)) c.send({ op: "sub", room: `fixture:${f.id}` });
    expect(await c.next((m) => m.op === "error" && m.code === "ROOM_LIMIT")).toBeTruthy();
    for (let i = 0; i < 100 && c.msgs.filter((m) => m.op === "snapshot").length < 50; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 200));
    expect(c.msgs.filter((m) => m.op === "snapshot")).toHaveLength(50);
    c.ws.close();
  });

  it("drops sockets silent for longer than the idle timeout", async () => {
    const g = await startGw({ heartbeatMs: 50, idleTimeoutMs: 250 });
    const quiet = connect(g.url, undefined, { autoPong: false });
    const alive = connect(g.url);
    await Promise.all([quiet.open, alive.open]);
    const closed = new Promise<boolean>((r) => quiet.ws.once("close", () => r(true)));
    expect(await Promise.race([closed, new Promise<boolean>((r) => setTimeout(() => r(false), 1500))])).toBe(true);
    expect(alive.ws.readyState).toBe(WebSocket.OPEN);
    alive.ws.close();
  });
});
