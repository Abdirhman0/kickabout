import { randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import type { Redis } from "ioredis";
import {
  CHANNELS, EVENT_TYPES, notifyPrefOf, PlayChangedPayload, STREAMS, type EventEnvelope, type GoalPayload, type NotificationPayload,
} from "@pw/contracts";
import { follows, makeEnvelope, notificationPrefs, notifications, pushSubscriptions, users, type Db } from "@pw/db";
import { translate } from "@pw/i18n/node";
import type { Logger } from "@pw/runtime";

export const GROUP = "notify";
export const DEDUPE_TTL_S = 24 * 3600;

export type PushSubscriptionRow = { endpoint: string; p256dh: string; auth: string };
/** Sends one Web Push message; resolves with the push service status or throws an error carrying `statusCode`. */
export type PushSender = (sub: PushSubscriptionRow, payload: string) => Promise<{ statusCode: number }>;

export type NotifyOptions = {
  db: Db;
  redis: Redis;
  /** Connection used for blocking XREADGROUP (defaults to `redis`; use a dedicated one in production). */
  reader?: Redis;
  log: Logger;
  push: PushSender | null;
  consumer?: string;
  streams?: { goal: string; play: string };
};

type Recipient = { id: string; locale: string };

/**
 * notify-worker (§8.7): consumer group `notify` on `ev:goal` (goal.scored → followers of either team, the fixture or the
 * league → in-app notification + rt:user toast + Web Push) and `ev:play` (Web Push for `payload.notify`; the api already
 * inserted the in-app notifications/toasts). N instances share the group; dedupe key goal:{fixtureId}:{h}-{a} (24 h).
 */
export class NotifyWorker {
  readonly streams: { goal: string; play: string };
  readonly consumer: string;
  private stopped = false;

  constructor(private readonly o: NotifyOptions) {
    this.streams = o.streams ?? { goal: STREAMS.goal, play: STREAMS.play };
    this.consumer = o.consumer ?? `notify-${process.pid}-${randomUUID().slice(0, 6)}`;
  }

  async ensureGroups(startId = "$"): Promise<void> {
    for (const s of [this.streams.goal, this.streams.play]) {
      try {
        await this.o.redis.xgroup("CREATE", s, GROUP, startId, "MKSTREAM");
      } catch (e) {
        if (!String(e).includes("BUSYGROUP")) throw e;
      }
    }
  }

  /** Reads one batch (own pending first when `pending`), handles and ACKs. Returns entries processed. */
  async poll(blockMs = 5000, pending = false): Promise<number> {
    const r = (await (this.o.reader ?? this.o.redis).xreadgroup(
      "GROUP", GROUP, this.consumer, "COUNT", 50, "BLOCK", blockMs, "STREAMS", this.streams.goal, this.streams.play,
      pending ? "0" : ">", pending ? "0" : ">",
    )) as [string, [string, string[]][]][] | null;
    if (!r) return 0;
    let n = 0;
    for (const [stream, entries] of r) {
      for (const [id, fields] of entries) {
        const i = fields.indexOf("envelope");
        try {
          if (i >= 0) {
            const env = JSON.parse(fields[i + 1]!) as EventEnvelope<unknown>;
            if (stream === this.streams.goal) await this.handleGoal(env as EventEnvelope<GoalPayload>);
            else await this.handlePlay(env);
          }
        } catch (e) {
          this.o.log.error("notify handler failed", { stream, id, e: String(e) });
        }
        await this.o.redis.xack(stream, GROUP, id);
        n++;
      }
    }
    return n;
  }

  async run(): Promise<void> {
    await this.ensureGroups();
    while ((await this.poll(0, true)) > 0 && !this.stopped);
    while (!this.stopped) {
      try {
        await this.poll(5000);
      } catch (e) {
        this.o.log.error("poll failed", { e: String(e) });
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }

  private async send(userId: string, title: string, bodyText: string, url: string, tag: string): Promise<number> {
    if (!this.o.push) return 0;
    const subs = await this.o.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    let sent = 0;
    for (const s of subs) {
      try {
        await this.o.push(s, JSON.stringify({ title, body: bodyText, url, tag }));
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await this.o.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
        else this.o.log.warn("push failed", { userId, code, e: String(e) });
      }
    }
    return sent;
  }

  async goalRecipients(p: GoalPayload, replay: boolean): Promise<Recipient[]> {
    const rows = await this.o.db
      .selectDistinct({
        id: users.id, locale: users.locale, isDemo: users.isDemo, goals: notificationPrefs.goals, replay: notificationPrefs.replayNotifications,
      })
      .from(follows)
      .innerJoin(users, eq(users.id, follows.userId))
      .leftJoin(notificationPrefs, eq(notificationPrefs.userId, users.id))
      .where(
        or(
          and(eq(follows.entityType, "team"), inArray(follows.entityId, [p.homeTeamId, p.awayTeamId])),
          and(eq(follows.entityType, "fixture"), eq(follows.entityId, p.fixtureId)),
          and(eq(follows.entityType, "league"), eq(follows.entityId, p.leagueId)),
        ),
      );
    // replay goals only to users who opted in ("Replay notifications": default ON for demo accounts, OFF otherwise)
    return rows.filter((r) => r.goals !== false && (!replay || (r.replay ?? r.isDemo))).map((r) => ({ id: r.id, locale: r.locale }));
  }

  async handleGoal(env: EventEnvelope<GoalPayload>): Promise<{ recipients: number; pushes: number }> {
    if (env.type !== EVENT_TYPES.goalScored) return { recipients: 0, pushes: 0 };
    const p = env.payload;
    const dedupe = `notify:dedupe:goal:${p.fixtureId}:${p.homeGoals}-${p.awayGoals}`;
    if ((await this.o.redis.set(dedupe, env.id, "EX", DEDUPE_TTL_S, "NX")) !== "OK") return { recipients: 0, pushes: 0 };
    const replay = env.source === "replay";
    const recipients = await this.goalRecipients(p, replay);
    const titleKey = replay ? "notify:goal.titleReplay" : "notify:goal.title";
    const bodyKey = "notify:goal.body";
    const url = `/live?fixture=${p.fixtureId}`;
    let pushes = 0;
    for (const u of recipients) {
      const vars = {
        home: p.homeShort, away: p.awayShort, homeGoals: p.homeGoals, awayGoals: p.awayGoals, minute: p.minute ?? "",
        scorer: p.scorer ?? translate("notify:goal.unknownScorer", u.locale), assist: p.assist ? ` (${p.assist})` : "",
      };
      const note: NotificationPayload = { id: randomUUID(), kind: "goal", titleKey, bodyKey, vars, url, createdAt: new Date().toISOString() };
      await this.o.db.insert(notifications).values({ id: note.id, userId: u.id, kind: "goal", payload: note });
      const toast = makeEnvelope({ type: EVENT_TYPES.notification, source: env.source, entityId: u.id, seq: 0, payload: note });
      await this.o.redis.publish(CHANNELS.user(u.id), JSON.stringify(toast));
      pushes += await this.send(u.id, translate(titleKey, u.locale, vars), translate(bodyKey, u.locale, vars), url, `goal:${p.fixtureId}`);
    }
    return { recipients: recipients.length, pushes };
  }

  async handlePlay(env: EventEnvelope<unknown>): Promise<number> {
    const parsed = PlayChangedPayload.safeParse(env.payload);
    const n = parsed.success ? parsed.data.notify : null;
    if (!n || !n.userIds.length) return 0;
    const rows = await this.o.db
      .select({ id: users.id, locale: users.locale, play: notificationPrefs.playUpdates })
      .from(users)
      .leftJoin(notificationPrefs, eq(notificationPrefs.userId, users.id))
      .where(inArray(users.id, n.userIds));
    let pushes = 0;
    for (const u of rows) {
      // kinds with their own preference were already filtered by the api (notify.userIds); the rest follow "Play updates"
      if (u.play === false && !notifyPrefOf(n.kind)) continue;
      pushes += await this.send(u.id, translate(n.titleKey, u.locale, n.vars), translate(n.bodyKey, u.locale, n.vars), n.url, `play:${n.kind}`);
    }
    return pushes;
  }
}
