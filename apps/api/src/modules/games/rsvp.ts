// Weekly RSVP ("Are you in this week?"): RSVP_LEAD_HOURS before an occurrence of a weekly series, the regulars (players
// who were in at the previous occurrence) are asked once. In = the normal join (in / waitlist / request); Out = leave
// if attached, else a "declined" row, so organizers see "8 in · 3 out · 2 no reply" early. Gated by the weeklyRsvp pref.
import type { FastifyInstance } from "fastify";
import { and, desc, eq, gt, inArray, isNotNull, lt, lte, ne } from "drizzle-orm";
import { RSVP_LEAD_HOURS, RsvpBody, err, type GameDetail } from "@pw/contracts";
import { gamePlayers, gameRsvps, games } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { notifyOf } from "../groups/service.ts";
import { joinGameTx, leaveGameTx } from "./routes.ts";
import { ACTIVE_STATUSES, gameDetail, gameManagerIds, gameUrl, gameVars, loadGame, playerIdsWith } from "./service.ts";

/** Asks the regulars of every weekly occurrence starting within RSVP_LEAD_HOURS (once per game). Returns users asked. */
export async function sendWeeklyRsvps(deps: Deps, now = new Date()): Promise<number> {
  const due = await deps.db
    .select()
    .from(games)
    .where(and(isNotNull(games.seriesId), inArray(games.status, ["scheduled", "full"]), gt(games.startsAt, now), lte(games.startsAt, new Date(now.getTime() + RSVP_LEAD_HOURS * 3600e3))))
    .limit(100);
  let asked = 0;
  for (const g of due) {
    if ((await deps.redis.set(`games:rsvp:${g.id}`, "1", "EX", 4 * 86400, "NX")) !== "OK") continue;
    await deps.db.transaction(async (tx) => {
      const [prev] = await tx
        .select({ id: games.id })
        .from(games)
        .where(and(eq(games.seriesId, g.seriesId!), lt(games.startsAt, g.startsAt), ne(games.status, "cancelled")))
        .orderBy(desc(games.startsAt))
        .limit(1);
      if (!prev) return;
      const regulars = await playerIdsWith(tx, prev.id, ["in"]);
      if (!regulars.length) return;
      await tx.insert(gameRsvps).values(regulars.map((userId) => ({ gameId: g.id, userId }))).onConflictDoNothing();
      const attached = new Set(await playerIdsWith(tx, g.id, ["in", "waitlist", "requested"]));
      const ask = regulars.filter((u) => !attached.has(u));
      await emitPlay(tx, {
        kind: "game.rsvp", userIds: [...regulars, ...(await gameManagerIds(tx, g))], gameId: g.id, groupIds: g.groupId ? [g.groupId] : [],
        notify: ask.length ? notifyOf("game.rsvp", ask, gameVars(g), gameUrl(g.id)) : null,
      });
      asked += ask.length;
    });
  }
  return asked;
}

export default async function rsvpRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  app.post("/games/:id/rsvp", { config: writeLimit }, async (req): Promise<GameDetail> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { answer } = body(req, RsvpBody);
    await retryTx(db, async (tx) => {
      const [asked] = await tx.select().from(gameRsvps).where(and(eq(gameRsvps.gameId, id), eq(gameRsvps.userId, me.id)));
      if (!asked) throw err("NOT_FOUND", "You were not asked about this game");
      if (answer === "in") await joinGameTx(tx, id, me.id, {});
      else {
        const [row] = await tx.select({ status: gamePlayers.status }).from(gamePlayers).where(and(eq(gamePlayers.gameId, id), eq(gamePlayers.userId, me.id)));
        if (row && ACTIVE_STATUSES.includes(row.status)) await leaveGameTx(tx, id, me.id);
        else {
          const g = await loadGame(tx, id, true);
          if (g.status === "cancelled" || g.status === "done" || g.startsAt.getTime() <= Date.now()) throw err("GAME_CLOSED", "This game is closed");
          if (!row) await tx.insert(gamePlayers).values({ gameId: id, userId: me.id, status: "declined" }).onConflictDoNothing();
          await emitPlay(tx, { kind: "game.rsvp", userIds: [me.id, ...(await gameManagerIds(tx, g))], gameId: id, groupIds: g.groupId ? [g.groupId] : [] });
        }
      }
      await tx.update(gameRsvps).set({ answer, answeredAt: new Date() }).where(and(eq(gameRsvps.gameId, id), eq(gameRsvps.userId, me.id)));
    });
    return gameDetail(db, id, me.id);
  });
}
