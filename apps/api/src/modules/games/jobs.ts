// v2 Phase B — game lifecycle jobs: mark finished games done, create the next weekly occurrence, 24 h reminders.
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { addDays, localDateOf, localTimeOf, parseTime, zonedWallToUtc } from "@pw/contracts";
import { gamePlayers, games } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import type { Job } from "../index.ts";
import { groupMemberIds, notifyOf } from "../groups/service.ts";
import { finishStaleLive } from "./live-score.ts";
import { sendWeeklyRsvps } from "./rsvp.ts";
import { gameAudience, gameUrl, gameVars, playerIdsWith, type GameRow } from "./service.ts";

/** scheduled/full games whose end has passed → done. Returns count. */
export async function markGamesDone(deps: Deps, now = new Date()): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(games)
      .set({ status: "done", updatedAt: now })
      .where(and(inArray(games.status, ["scheduled", "full"]), sql`${games.startsAt} + make_interval(mins => ${games.durationMin}) <= ${now.toISOString()}::timestamptz`))
      .returning();
    for (const g of rows) await emitPlay(tx, { kind: "game.done", userIds: await gameAudience(tx, g), gameId: g.id, groupIds: g.groupId ? [g.groupId] : [] });
    return rows.length;
  });
}

/** Same local wall time one week later (DST-safe); null when past `recurrenceUntil`. */
export function nextOccurrence(g: Pick<GameRow, "startsAt" | "timezone" | "recurrenceUntil">): Date | null {
  const date = addDays(localDateOf(g.startsAt.getTime(), g.timezone), 7);
  if (g.recurrenceUntil && date > g.recurrenceUntil) return null;
  const t = zonedWallToUtc(date, parseTime(localTimeOf(g.startsAt.getTime(), g.timezone)), g.timezone);
  return new Date(t ?? g.startsAt.getTime() + 7 * 86400e3);
}

/**
 * Weekly series are materialised lazily: once an occurrence starts within the next 6 days, the following one is
 * created (organizer "in" if they played this one; group members are told). Returns the number created.
 */
export async function createNextOccurrences(deps: Deps, now = new Date()): Promise<number> {
  const due = await deps.db
    .select({ id: games.id })
    .from(games)
    .where(and(eq(games.recurrence, "weekly"), eq(games.nextCreated, false), lte(games.startsAt, new Date(now.getTime() + 6 * 86400e3))))
    .limit(100);
  let n = 0;
  for (const { id } of due) {
    await deps.db.transaction(async (tx) => {
      const [g] = await tx.select().from(games).where(eq(games.id, id)).for("update", { skipLocked: true });
      if (!g || g.nextCreated || g.recurrence !== "weekly") return;
      await tx.update(games).set({ nextCreated: true }).where(eq(games.id, id));
      const startsAt = nextOccurrence(g);
      if (!startsAt) return;
      const nextId = randomUUID();
      const [next] = await tx
        .insert(games)
        .values({
          id: nextId, groupId: g.groupId, opponentGroupId: g.opponentGroupId, organizerUserId: g.organizerUserId, title: g.title, startsAt,
          durationMin: g.durationMin, timezone: g.timezone, placeId: g.placeId, pitchFieldId: g.pitchFieldId, reservationId: null, geom: g.geom, placeName: g.placeName,
          format: g.format, maxPlayers: g.maxPlayers, minPlayers: g.minPlayers, costPerPlayerMinor: g.costPerPlayerMinor, currency: g.currency,
          level: g.level, type: g.type, visibility: g.visibility, status: "scheduled", recurrence: "weekly", recurrenceUntil: g.recurrenceUntil,
          seriesId: g.seriesId ?? g.id, nextCreated: false, note: g.note, isDemo: g.isDemo,
        })
        .returning();
      if (g.organizerUserId && (await playerIdsWith(tx, g.id, ["in"])).includes(g.organizerUserId)) {
        await tx.insert(gamePlayers).values({ gameId: nextId, userId: g.organizerUserId, status: "in", addedBy: g.organizerUserId });
      }
      const members = (await groupMemberIds(tx, [g.groupId])).filter((u) => u !== g.organizerUserId);
      await emitPlay(tx, {
        kind: "game.created", userIds: [...(g.organizerUserId ? [g.organizerUserId] : []), ...members], gameId: nextId, groupIds: g.groupId ? [g.groupId] : [],
        notify: members.length ? notifyOf("game.new", members, { ...gameVars(next!), group: "" }, gameUrl(nextId)) : null,
      });
      n++;
    });
  }
  return n;
}

/** ≤ 24 h before kickoff: remind every "in" player once (Redis SET NX games:reminded:{id}). Returns users reminded. */
export async function sendGameReminders(deps: Deps, now = new Date()): Promise<number> {
  const rows = await deps.db
    .select()
    .from(games)
    .where(and(inArray(games.status, ["scheduled", "full"]), gt(games.startsAt, now), lte(games.startsAt, new Date(now.getTime() + 24 * 3600e3))));
  let sent = 0;
  for (const g of rows) {
    const ok = await deps.redis.set(`games:reminded:${g.id}`, "1", "EX", 3 * 86400, "NX");
    if (ok !== "OK") continue;
    await deps.db.transaction(async (tx) => {
      const ins = await playerIdsWith(tx, g.id, ["in"]);
      if (!ins.length) return;
      await emitPlay(tx, {
        kind: "game.reminder", userIds: ins, gameId: g.id, groupIds: g.groupId ? [g.groupId] : [],
        notify: notifyOf("game.reminder", ins, gameVars(g), gameUrl(g.id)),
      });
      sent += ins.length;
    });
  }
  return sent;
}

/** ≤ 1 h before kickoff: "starts in 1 hour" to every "in" player once (Redis SET NX games:soon:{id}). Returns users told. */
export async function sendStartingSoon(deps: Deps, now = new Date()): Promise<number> {
  const rows = await deps.db
    .select()
    .from(games)
    .where(and(inArray(games.status, ["scheduled", "full"]), gt(games.startsAt, now), lte(games.startsAt, new Date(now.getTime() + 3600e3))));
  let sent = 0;
  for (const g of rows) {
    if ((await deps.redis.set(`games:soon:${g.id}`, "1", "EX", 2 * 86400, "NX")) !== "OK") continue;
    await deps.db.transaction(async (tx) => {
      const ins = await playerIdsWith(tx, g.id, ["in"]);
      if (!ins.length) return;
      await emitPlay(tx, {
        kind: "game.startingSoon", userIds: ins, gameId: g.id, groupIds: g.groupId ? [g.groupId] : [],
        notify: notifyOf("game.startingSoon", ins, gameVars(g), gameUrl(g.id)),
      });
      sent += ins.length;
    });
  }
  return sent;
}

export const gamesJobs: Job[] = [
  { name: "games.startingSoon", everyMs: 60_000, run: async (deps) => void (await sendStartingSoon(deps)) },
  {
    name: "games.lifecycle",
    everyMs: 60_000,
    run: async (deps) => {
      await markGamesDone(deps);
      await createNextOccurrences(deps);
      await finishStaleLive(deps.db);
    },
  },
  { name: "games.reminder", everyMs: 60_000, run: async (deps) => void (await sendGameReminders(deps)) },
  { name: "games.rsvp", everyMs: 60_000, run: async (deps) => void (await sendWeeklyRsvps(deps)) },
];
