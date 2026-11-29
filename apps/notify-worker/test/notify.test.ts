import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { follows, leagues, makeEnvelope, notificationPrefs, notifications, orm, pushSubscriptions, teams, users } from "@pw/db";
import { createRedis } from "@pw/runtime";
import type { GoalPayload } from "@pw/contracts";
import { NotifyWorker, type PushSender } from "../src/worker.ts";

const silent = { info: () => {}, warn: () => {}, error: () => {} };
let t: TestDb;
let redis: Redis;
let sub: Redis;
const pushed: { endpoint: string; payload: { title: string; body: string; url: string } }[] = [];
const push: PushSender = async (s, payload) => {
  if (s.endpoint.endsWith("/gone")) throw Object.assign(new Error("gone"), { statusCode: 410 });
  pushed.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
  return { statusCode: 201 };
};
let worker: NotifyWorker;
const toasts: { channel: string; msg: { type: string; payload: { titleKey: string; vars: Record<string, unknown> } } }[] = [];
const ids: Record<string, string> = {};
let goal: GoalPayload;

beforeAll(async () => {
  t = await createTestDb("pwnotify");
  const url = (process.env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, "");
  redis = createRedis(url, { db: 19 });
  sub = createRedis(url, { db: 19 });
  await redis.flushdb();
  await sub.psubscribe("rt:user:*");
  // Pub/Sub ignores the Redis db index: only count toasts for this test's users (a running stack publishes too).
  sub.on("pmessage", (_p, channel, m) => {
    if (Object.values(ids).some((id) => channel === `rt:user:${id}`)) toasts.push({ channel, msg: JSON.parse(m) });
  });
  const [lg] = await t.db.insert(leagues).values({ name: "League" }).returning();
  const [h] = await t.db.insert(teams).values({ name: "Liverpool", shortName: "LIV" }).returning();
  const [a] = await t.db.insert(teams).values({ name: "Sunderland", shortName: "SUN" }).returning();
  const mk = async (name: string, locale: "en" | "tr" | "ar", isDemo: boolean) => {
    const [u] = await t.db.insert(users).values({ email: `${name}@n.test`, passwordHash: "x", displayName: name, locale, isDemo }).returning();
    ids[name] = u!.id;
    return u!.id;
  };
  const tr = await mk("tr", "tr", false); // follows home team, real user
  const demo = await mk("demo", "ar", true); // follows league, demo account → replay on by default
  const off = await mk("off", "en", false); // follows away team, goals pref off
  await mk("nobody", "en", false);
  await t.db.insert(follows).values([
    { userId: tr, entityType: "team", entityId: h!.id },
    { userId: demo, entityType: "league", entityId: lg!.id },
    { userId: off, entityType: "team", entityId: a!.id },
  ]);
  await t.db.insert(notificationPrefs).values({ userId: off, goals: false });
  await t.db.insert(pushSubscriptions).values([
    { userId: tr, endpoint: "https://push.test/tr", p256dh: "p", auth: "a" },
    { userId: tr, endpoint: "https://push.test/gone", p256dh: "p", auth: "a" },
    { userId: demo, endpoint: "https://push.test/demo", p256dh: "p", auth: "a" },
  ]);
  goal = {
    fixtureId: randomUUID(), homeGoals: 1, awayGoals: 0, teamId: h!.id, minute: 59, scorer: "Roberto Firmino", assist: "James Milner",
    homeShort: "LIV", awayShort: "SUN", leagueId: lg!.id, homeTeamId: h!.id, awayTeamId: a!.id,
  };
  worker = new NotifyWorker({ db: t.db, redis, log: silent, push });
  await worker.ensureGroups();
});
afterAll(async () => {
  sub.disconnect();
  redis.disconnect();
  await t.drop();
});

const xadd = (stream: string, env: unknown) => redis.xadd(stream, "*", "envelope", JSON.stringify(env));

describe("notify-worker", () => {
  it("live goal → followers of team/fixture/league get in-app + toast + localized push; 410 deletes the subscription", async () => {
    await xadd("ev:goal", makeEnvelope({ type: "goal.scored", source: "live", entityId: goal.fixtureId, seq: 3, payload: goal }));
    expect(await worker.poll(100)).toBe(1);
    const rows = await t.db.select().from(notifications);
    expect(rows.map((r) => r.userId).sort()).toEqual([ids.tr, ids.demo].sort());
    expect(rows[0]!.payload).toMatchObject({ kind: "goal", titleKey: "notify:goal.title", bodyKey: "notify:goal.body", url: `/live?fixture=${goal.fixtureId}` });
    expect(pushed.map((p) => p.endpoint).sort()).toEqual(["https://push.test/demo", "https://push.test/tr"]);
    expect(pushed.find((p) => p.endpoint.endsWith("/tr"))!.payload).toEqual({ title: "GOL · LIV 1–0 SUN", body: "59' Roberto Firmino (James Milner)", url: `/live?fixture=${goal.fixtureId}`, tag: `goal:${goal.fixtureId}` });
    expect(pushed.find((p) => p.endpoint.endsWith("/demo"))!.payload.title).toBe("هدف · LIV 1–0 SUN");
    expect(await t.db.select().from(pushSubscriptions).where(orm.eq(pushSubscriptions.endpoint, "https://push.test/gone"))).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 150));
    expect(toasts.filter((x) => x.msg.type === "user.notification").map((x) => x.channel).sort()).toEqual([`rt:user:${ids.tr}`, `rt:user:${ids.demo}`].sort());
  });

  it("dedupe goal:{fixtureId}:{h}-{a} (24 h); goal.enriched does not re-notify", async () => {
    pushed.length = 0;
    await xadd("ev:goal", makeEnvelope({ type: "goal.scored", source: "live", entityId: goal.fixtureId, seq: 4, payload: goal }));
    await xadd("ev:goal", makeEnvelope({ type: "goal.enriched", source: "live", entityId: goal.fixtureId, seq: 5, payload: goal }));
    expect(await worker.poll(100)).toBe(2);
    expect(pushed).toHaveLength(0);
    expect(await t.db.select().from(notifications)).toHaveLength(2);
    expect(await redis.ttl(`notify:dedupe:goal:${goal.fixtureId}:1-0`)).toBeGreaterThan(86000);
  });

  it("replay goals only reach users who opted in (demo default on)", async () => {
    pushed.length = 0;
    const g2 = { ...goal, fixtureId: randomUUID(), scorer: null, assist: null };
    await xadd("ev:goal", makeEnvelope({ type: "goal.scored", source: "replay", entityId: g2.fixtureId, seq: 2, payload: g2 }));
    await worker.poll(100);
    expect(pushed.map((p) => p.endpoint)).toEqual(["https://push.test/demo"]);
    expect(pushed[0]!.payload).toMatchObject({ title: "إعادة · هدف · LIV 1–0 SUN", body: "59' هدف" });
    // opt the tr user in → receives the next replay goal
    await t.db.insert(notificationPrefs).values({ userId: ids.tr!, replayNotifications: true });
    pushed.length = 0;
    const g3 = { ...g2, homeGoals: 2 };
    await xadd("ev:goal", makeEnvelope({ type: "goal.scored", source: "replay", entityId: g2.fixtureId, seq: 3, payload: g3 }));
    await worker.poll(100);
    expect(pushed.map((p) => p.endpoint).sort()).toEqual(["https://push.test/demo", "https://push.test/tr"]);
  });

  it("ev:play notify → Web Push only (api already wrote in-app rows)", async () => {
    pushed.length = 0;
    const before = (await t.db.select().from(notifications)).length;
    const payload = {
      kind: "challenge.created", userIds: [ids.tr], teamIds: [], matchId: null, reservationId: null, pitchId: null,
      notify: { userIds: [ids.tr], kind: "challenge.received", titleKey: "notify:title", bodyKey: "notify:goal.unknownScorer", vars: {}, url: "/play" },
    };
    await xadd("ev:play", makeEnvelope({ type: "play.changed", source: "manual", entityId: "x", seq: 0, payload }));
    expect(await worker.poll(100)).toBe(1);
    expect(pushed).toEqual([{ endpoint: "https://push.test/tr", payload: { title: "Bildirimler", body: "Gol", url: "/play", tag: "play:challenge.received" } }]);
    expect((await t.db.select().from(notifications)).length).toBe(before);
  });
});
