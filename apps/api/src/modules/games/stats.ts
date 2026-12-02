// Pickup-game stats (goals / assists) after a game has ended:
//  - organizers (game organizer, group organizers/co-organizers, coaches of the group, admins) record lines for any
//    player who was "in" — confirmed at once; they also confirm or drop players' own submissions;
//  - a player of the game may submit their own line → pending until an organizer confirms;
//  - career totals on the player card: finished games, confirmed goals/assists, MOTM (top final match rating).
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { RecordStatsBody, SubmitMyStatsBody, err, type CareerStatsDTO, type GameStatsDTO } from "@pw/contracts";
import { computeFinalRating } from "@pw/league";
import { gameMatchRatings, gamePlayers, gamePlayerStats, games, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { avatarSeed } from "../groups/service.ts";
import { canManageGame, gameAudience, loadGame, type GameRow } from "./service.ts";

const UserParams = z.object({ id: z.string().uuid(), userId: z.string().uuid() });

export const gameEnded = (g: Pick<GameRow, "status" | "startsAt" | "durationMin">, now = new Date()) =>
  g.status !== "cancelled" && (g.status === "done" || g.startsAt.getTime() + g.durationMin * 60e3 <= now.getTime());

/** Man of the match per game: the player(s) with the highest final match rating. */
export async function motmByGame(db: DbOrTx, gameIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!gameIds.length) return out;
  const rows = await db
    .select({ gameId: gameMatchRatings.gameId, target: gameMatchRatings.targetUserId, rater: gameMatchRatings.raterUserId, value: gameMatchRatings.value })
    .from(gameMatchRatings)
    .where(inArray(gameMatchRatings.gameId, gameIds));
  const byGame = new Map<string, Map<string, { raterId: string; value: number; isSelfRating: boolean }[]>>();
  for (const r of rows) {
    const g = byGame.get(r.gameId) ?? new Map();
    const list = g.get(r.target) ?? [];
    list.push({ raterId: r.rater, value: Number(r.value), isSelfRating: r.rater === r.target });
    g.set(r.target, list);
    byGame.set(r.gameId, g);
  }
  for (const [gameId, targets] of byGame) {
    let best = -1;
    let who: string[] = [];
    for (const [userId, rs] of targets) {
      const f = computeFinalRating(rs);
      if (!f) continue;
      if (f.value > best) {
        best = f.value;
        who = [userId];
      } else if (f.value === best) who.push(userId);
    }
    if (who.length) out.set(gameId, who);
  }
  return out;
}

export async function careerStats(db: DbOrTx, userId: string): Promise<CareerStatsDTO> {
  const played = await db
    .select({ id: games.id })
    .from(gamePlayers)
    .innerJoin(games, eq(games.id, gamePlayers.gameId))
    .where(
      and(
        eq(gamePlayers.userId, userId),
        eq(gamePlayers.status, "in"),
        sql`${games.status} <> 'cancelled'`,
        sql`(${games.status} = 'done' or ${games.startsAt} + make_interval(mins => ${games.durationMin}) <= now())`,
      ),
    );
  const [s] = await db
    .select({ goals: sql<number>`coalesce(sum(${gamePlayerStats.goals}), 0)::int`, assists: sql<number>`coalesce(sum(${gamePlayerStats.assists}), 0)::int` })
    .from(gamePlayerStats)
    .where(and(eq(gamePlayerStats.userId, userId), eq(gamePlayerStats.status, "confirmed")));
  const motm = await motmByGame(db, played.map((p) => p.id));
  return {
    games: played.length,
    goals: Number(s?.goals ?? 0),
    assists: Number(s?.assists ?? 0),
    motm: [...motm.values()].filter((who) => who.includes(userId)).length,
  };
}

async function inPlayers(db: DbOrTx, gameId: string) {
  return db
    .select({ userId: gamePlayers.userId, side: gamePlayers.side, displayName: users.displayName })
    .from(gamePlayers)
    .innerJoin(users, eq(users.id, gamePlayers.userId))
    .where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.status, "in")));
}

export default async function gameStatsRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  async function view(gameId: string, viewerId: string | null): Promise<GameStatsDTO> {
    const g = await loadGame(db, gameId);
    const open = gameEnded(g);
    const players = await inPlayers(db, gameId);
    const manager = viewerId ? await canManageGame(db, g, viewerId) : false;
    const rows = await db.select().from(gamePlayerStats).where(eq(gamePlayerStats.gameId, gameId));
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    const motm = (await motmByGame(db, [gameId])).get(gameId) ?? [];
    return {
      gameId,
      open,
      canEdit: open && manager,
      canSubmit: open && !!viewerId && players.some((p) => p.userId === viewerId),
      rows: players
        .map((p) => {
          const r = byUser.get(p.userId);
          // pending lines are shown to organizers and to their author only
          const visible = r && (r.status === "confirmed" || manager || p.userId === viewerId);
          return {
            userId: p.userId, displayName: p.displayName, avatarSeed: avatarSeed(p.userId), side: p.side,
            goals: visible ? r.goals : 0, assists: visible ? r.assists : 0, status: visible ? r.status : ("none" as const),
          };
        })
        .sort((a, b) => b.goals - a.goals || b.assists - a.assists || a.displayName.localeCompare(b.displayName)),
      motm,
      pending: manager ? rows.filter((r) => r.status === "pending").length : 0,
    };
  }

  async function requireOpen(tx: DbOrTx, id: string) {
    const g = await loadGame(tx, id);
    if (!gameEnded(g)) throw err("INVALID_STATE", g.status === "cancelled" ? "This game was cancelled" : "Stats open when the game ends");
    return g;
  }

  // signed-in only, like the game page itself (the roster of invite-only games is not public)
  app.get("/games/:id/stats", async (req) => view(params(req, IdParam).id, requireUser(req).id));

  /** Organizers: record (and confirm) lines for players who were in. */
  app.put("/games/:id/stats", { config: writeLimit }, async (req): Promise<GameStatsDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, RecordStatsBody);
    await retryTx(db, async (tx) => {
      const g = await requireOpen(tx, id);
      if (!(await canManageGame(tx, g, me.id))) throw err("NOT_ORGANIZER", "Only the game's organizers can record stats");
      const ins = new Set((await inPlayers(tx, id)).map((p) => p.userId));
      if (b.players.some((p) => !ins.has(p.userId))) throw err("VALIDATION", "Stats are for players who played this game");
      for (const p of b.players) {
        const v = { goals: p.goals, assists: p.assists, status: "confirmed" as const, confirmedBy: me.id, updatedAt: new Date() };
        await tx.insert(gamePlayerStats).values({ gameId: id, userId: p.userId, submittedBy: me.id, ...v }).onConflictDoUpdate({ target: [gamePlayerStats.gameId, gamePlayerStats.userId], set: v });
      }
      await emitPlay(tx, { kind: "game.stats", userIds: await gameAudience(tx, g), gameId: id, groupIds: g.groupId ? [g.groupId] : [] });
    });
    return view(id, me.id);
  });

  /** A player submits their own line → pending (a confirmed line goes back to pending when changed). */
  app.put("/games/:id/stats/me", { config: writeLimit }, async (req): Promise<GameStatsDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, SubmitMyStatsBody);
    await retryTx(db, async (tx) => {
      const g = await requireOpen(tx, id);
      if (!(await inPlayers(tx, id)).some((p) => p.userId === me.id)) throw err("FORBIDDEN", "Only players of this game can submit stats");
      const manager = await canManageGame(tx, g, me.id);
      const v = { goals: b.goals, assists: b.assists, status: manager ? ("confirmed" as const) : ("pending" as const), submittedBy: me.id, confirmedBy: manager ? me.id : null, updatedAt: new Date() };
      await tx.insert(gamePlayerStats).values({ gameId: id, userId: me.id, ...v }).onConflictDoUpdate({ target: [gamePlayerStats.gameId, gamePlayerStats.userId], set: v });
      await emitPlay(tx, { kind: "game.stats", userIds: await gameAudience(tx, g), gameId: id, groupIds: g.groupId ? [g.groupId] : [] });
    });
    return view(id, me.id);
  });

  const decide = (confirm: boolean) => async (req: FastifyRequest): Promise<GameStatsDTO> => {
    const me = requireUser(req);
    const { id, userId } = params(req, UserParams);
    await retryTx(db, async (tx) => {
      const g = await requireOpen(tx, id);
      if (!(await canManageGame(tx, g, me.id))) throw err("NOT_ORGANIZER", "Only the game's organizers can confirm stats");
      const [row] = await tx.select().from(gamePlayerStats).where(and(eq(gamePlayerStats.gameId, id), eq(gamePlayerStats.userId, userId)));
      if (!row) throw err("NOT_FOUND", "No stats for this player");
      if (confirm) await tx.update(gamePlayerStats).set({ status: "confirmed", confirmedBy: me.id, updatedAt: new Date() }).where(and(eq(gamePlayerStats.gameId, id), eq(gamePlayerStats.userId, userId)));
      else await tx.delete(gamePlayerStats).where(and(eq(gamePlayerStats.gameId, id), eq(gamePlayerStats.userId, userId)));
      await emitPlay(tx, { kind: "game.stats", userIds: await gameAudience(tx, g), gameId: id, groupIds: g.groupId ? [g.groupId] : [] });
    });
    return view(id, me.id);
  };
  app.post("/games/:id/stats/:userId/confirm", { config: writeLimit }, decide(true));
  app.delete("/games/:id/stats/:userId", { config: writeLimit }, decide(false));
}
