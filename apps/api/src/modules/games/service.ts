// Game helpers (v2 Phase B): summaries/detail DTOs, join rules, waitlist promotion, audiences.
import { globalRole } from "../../lib/roles.ts";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import {
  err, localDateOf, localTimeOf, roundDistanceKm, type GameDetail, type GameNeedDTO, type GameRsvpDTO, type GamePlayerDTO, type GamePlayerStatus, type GameSummary,
} from "@pw/contracts";
import { gameNeeds, gamePlayers, gameRsvps, games, groupMembers, pitchReservations, users, type DbOrTx } from "@pw/db";
import { fieldsWithPitch, pointSql, stripField, stripPitch } from "../play/common.ts";
import { avatarSeed, groupOrganizerIds, groupRefs, userRefs, viewerHome } from "../groups/service.ts";

export type GameRow = typeof games.$inferSelect;
type Point = { lat: number; lng: number };

/** Statuses that keep a user attached to a game (they see its updates). */
export const ACTIVE_STATUSES: GamePlayerStatus[] = ["in", "waitlist", "requested", "invited"];

export const gameLabel = (g: Pick<GameRow, "title" | "placeName">) => g.title || g.placeName;
export const gameWhen = (g: Pick<GameRow, "startsAt" | "timezone">) =>
  `${localDateOf(g.startsAt.getTime(), g.timezone)} ${localTimeOf(g.startsAt.getTime(), g.timezone)}`;
export const gameUrl = (id: string) => `/play/games/${id}`;
export const gameVars = (g: GameRow) => ({ game: gameLabel(g), when: gameWhen(g), place: g.placeName });

export async function loadGame(db: DbOrTx, id: string, lock = false): Promise<GameRow> {
  const q = db.select().from(games).where(eq(games.id, id));
  const [g] = lock ? await q.for("update") : await q;
  if (!g) throw err("NOT_FOUND", "Game not found");
  return g;
}

/** Organizer of the game, or organizer/co-organizer of its group. */
export async function canManageGame(db: DbOrTx, g: GameRow, userId: string): Promise<boolean> {
  if (g.organizerUserId === userId) return true;
  const account = await globalRole(db, userId);
  if (account === "admin") return true; // admin manages every game
  if (!g.groupId) return false;
  if (account === "coach" && (await db.select({ r: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, g.groupId), eq(groupMembers.userId, userId)))).length) return true;
  const [m] = await db
    .select({ role: groupMembers.role })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, g.groupId), eq(groupMembers.userId, userId), inArray(groupMembers.role, ["organizer", "co_organizer"])));
  return !!m;
}

export async function requireGameManager(db: DbOrTx, g: GameRow, userId: string): Promise<void> {
  if (!(await canManageGame(db, g, userId))) throw err("NOT_ORGANIZER", "Only the game's organizers can do this");
}

export function assertOpen(g: GameRow, now = new Date()): void {
  if (g.status === "cancelled" || g.status === "done" || g.startsAt.getTime() <= now.getTime()) throw err("GAME_CLOSED", "This game is closed");
}

/** Which of the game's groups the user belongs to ("A" = host group, "B" = opponent group). */
export async function groupSideOf(db: DbOrTx, g: GameRow, userId: string): Promise<"A" | "B" | null> {
  const ids = [g.groupId, g.opponentGroupId].filter((x): x is string => !!x);
  if (!ids.length) return null;
  const rows = await db.select({ groupId: groupMembers.groupId }).from(groupMembers).where(and(inArray(groupMembers.groupId, ids), eq(groupMembers.userId, userId)));
  if (rows.some((r) => r.groupId === g.groupId)) return "A";
  if (rows.some((r) => r.groupId === g.opponentGroupId)) return "B";
  return null;
}

/**
 * Join rules: open + public games are instant for everyone; internal / vs-group / invite-only games are instant for
 * members of the game's group(s) and for invited users, everyone else sends a request. Removed players must request.
 */
export function needsApproval(g: Pick<GameRow, "type" | "visibility">, ctx: { inGroup: boolean; invited: boolean; removed: boolean; manager: boolean }): boolean {
  if (ctx.manager || ctx.invited) return false;
  if (ctx.removed) return true;
  if (ctx.inGroup) return false;
  return g.type !== "open" || g.visibility !== "public";
}

export async function countIn(db: DbOrTx, gameId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(gamePlayers).where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.status, "in")));
  return Number(r?.n ?? 0);
}

/** Recomputes scheduled ⇄ full. Returns true when the game just became full. Call with the game row locked. */
export async function refreshFull(tx: DbOrTx, g: GameRow): Promise<boolean> {
  if (g.status !== "scheduled" && g.status !== "full") return false;
  const n = await countIn(tx, g.id);
  const next = n >= g.maxPlayers ? "full" : "scheduled";
  if (next !== g.status) {
    await tx.update(games).set({ status: next, updatedAt: new Date() }).where(eq(games.id, g.id));
    g.status = next;
    return next === "full";
  }
  return false;
}

/** Moves the first waitlisted players (queue order) to `in` while there is room. Returns the promoted user ids. */
export async function promoteWaitlist(tx: DbOrTx, g: GameRow): Promise<string[]> {
  let free = g.maxPlayers - (await countIn(tx, g.id));
  if (free <= 0) return [];
  const queue = await tx
    .select({ userId: gamePlayers.userId })
    .from(gamePlayers)
    .where(and(eq(gamePlayers.gameId, g.id), eq(gamePlayers.status, "waitlist")))
    .orderBy(asc(gamePlayers.queuedAt), asc(gamePlayers.userId))
    .limit(free);
  const promoted: string[] = [];
  for (const q of queue) {
    if (free-- <= 0) break;
    await tx.update(gamePlayers).set({ status: "in", queuedAt: new Date(), updatedAt: new Date() }).where(and(eq(gamePlayers.gameId, g.id), eq(gamePlayers.userId, q.userId)));
    promoted.push(q.userId);
  }
  return promoted;
}

/** Users whose screens must refresh for a game change: attached players + game organizer + group organizers. */
export async function gameAudience(db: DbOrTx, g: GameRow, extra: string[] = []): Promise<string[]> {
  const players = await db
    .select({ userId: gamePlayers.userId })
    .from(gamePlayers)
    .where(and(eq(gamePlayers.gameId, g.id), inArray(gamePlayers.status, ACTIVE_STATUSES)));
  return [...new Set([...players.map((p) => p.userId), ...(g.organizerUserId ? [g.organizerUserId] : []), ...(await gameManagerIds(db, g)), ...extra])];
}

export async function gameManagerIds(db: DbOrTx, g: GameRow): Promise<string[]> {
  return [...new Set([...(g.organizerUserId ? [g.organizerUserId] : []), ...(await groupOrganizerIds(db, [g.groupId]))])];
}

export async function playerIdsWith(db: DbOrTx, gameId: string, statuses: GamePlayerStatus[]): Promise<string[]> {
  const rows = await db.select({ userId: gamePlayers.userId }).from(gamePlayers).where(and(eq(gamePlayers.gameId, gameId), inArray(gamePlayers.status, statuses)));
  return rows.map((r) => r.userId);
}

/** Summaries for `ids` (order kept). Distance from `origin` (default: the viewer's home area). */
export async function loadGameSummaries(db: DbOrTx, ids: string[], viewerId: string, origin?: Point | null, now = new Date()): Promise<GameSummary[]> {
  if (!ids.length) return [];
  const o = origin === undefined ? await viewerHome(db, viewerId) : origin;
  const rows = await db
    .select({
      g: games,
      dist: o ? sql<number>`ST_Distance(${games.geom}, ${pointSql(o)}) / 1000` : sql<null>`null`,
      nIn: sql<number>`(select count(*)::int from game_players p where p.game_id = "games"."id" and p.status = 'in')`,
      nWait: sql<number>`(select count(*)::int from game_players p where p.game_id = "games"."id" and p.status = 'waitlist')`,
      nReq: sql<number>`(select count(*)::int from game_players p where p.game_id = "games"."id" and p.status = 'requested')`,
      myStatus: sql<GamePlayerStatus | null>`(select p.status::text from game_players p where p.game_id = "games"."id" and p.user_id = ${viewerId})`,
      myGroups: sql<string[]>`(select coalesce(array_agg(m.group_id::text), '{}') from group_members m where m.user_id = ${viewerId} and (m.group_id = "games"."group_id" or m.group_id = "games"."opponent_group_id"))`,
      myManaged: sql<boolean>`exists(select 1 from group_members m where m.user_id = ${viewerId} and m.group_id = "games"."group_id" and m.role in ('organizer','co_organizer'))`,
    })
    .from(games)
    .where(inArray(games.id, ids));
  const fields = await fieldsWithPitch(db, rows.flatMap((r) => (r.g.pitchFieldId ? [r.g.pitchFieldId] : [])));
  const gRefs = await groupRefs(db, rows.flatMap((r) => [r.g.groupId, r.g.opponentGroupId]));
  const uRefs = await userRefs(db, rows.map((r) => r.g.organizerUserId));
  const byId = new Map(rows.map((r) => [r.g.id, r]));
  const needs = await openNeeds(db, ids, now);
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const g = r.g;
    const f = g.pitchFieldId ? fields.get(g.pitchFieldId) : undefined;
    const nIn = Number(r.nIn);
    const free = Math.max(0, g.maxPlayers - nIn);
    const manager = g.organizerUserId === viewerId || !!r.myManaged;
    const myStatus = r.myStatus ?? null;
    let joinMode: GameSummary["joinMode"];
    if (g.status === "cancelled" || g.status === "done" || g.startsAt.getTime() <= now.getTime() || myStatus === "in" || myStatus === "waitlist" || myStatus === "requested") {
      joinMode = "closed";
    } else if (needsApproval(g, { inGroup: (r.myGroups ?? []).length > 0, invited: myStatus === "invited", removed: myStatus === "removed", manager })) {
      joinMode = "request";
    } else joinMode = free > 0 ? "instant" : "waitlist";
    return [{
      id: g.id,
      title: g.title,
      type: g.type,
      format: g.format,
      level: g.level,
      visibility: g.visibility,
      status: g.status,
      startsAt: g.startsAt.toISOString(),
      endsAt: new Date(g.startsAt.getTime() + g.durationMin * 60e3).toISOString(),
      durationMin: g.durationMin,
      timezone: g.timezone,
      localDate: localDateOf(g.startsAt.getTime(), g.timezone),
      localTime: localTimeOf(g.startsAt.getTime(), g.timezone),
      place: {
        kind: g.pitchFieldId || f ? "pitch" : "custom",
        placeId: g.placeId ?? null,
        name: g.placeName,
        location: { lat: g.geom.lat, lng: g.geom.lng },
        pitch: f ? stripPitch(f.pitch) : null,
        field: f ? stripField(f) : null,
      },
      distanceKm: r.dist === null || r.dist === undefined ? null : roundDistanceKm(Number(r.dist)),
      counts: { in: nIn, waitlist: Number(r.nWait), requested: Number(r.nReq), max: g.maxPlayers, min: g.minPlayers, freeSpots: free },
      cost: g.costPerPlayerMinor !== null && g.currency ? { perPlayerMinor: g.costPerPlayerMinor, currency: g.currency } : null,
      group: g.groupId ? gRefs.get(g.groupId) ?? null : null,
      opponentGroup: g.opponentGroupId ? gRefs.get(g.opponentGroupId) ?? null : null,
      organizer: g.organizerUserId ? uRefs.get(g.organizerUserId) ?? null : null,
      recurrence: g.recurrence === "weekly" ? { weekly: true as const, until: g.recurrenceUntil } : null,
      myStatus,
      canManage: manager,
      joinMode,
      need: g.status === "cancelled" || g.status === "done" ? null : needs.get(g.id) ?? null,
    }];
  });
}

export async function playerDTOs(db: DbOrTx, g: GameRow, statuses: GamePlayerStatus[], viewerId: string, manager: boolean): Promise<GamePlayerDTO[]> {
  const rows = await db
    .select({ p: gamePlayers, displayName: users.displayName })
    .from(gamePlayers)
    .innerJoin(users, eq(users.id, gamePlayers.userId))
    .where(and(eq(gamePlayers.gameId, g.id), inArray(gamePlayers.status, statuses)))
    .orderBy(sql`case ${gamePlayers.status} when 'in' then 0 when 'waitlist' then 1 when 'requested' then 2 else 3 end`, asc(gamePlayers.queuedAt), asc(gamePlayers.userId));
  return rows.map(({ p, displayName }) => ({
    userId: p.userId,
    displayName,
    avatarSeed: avatarSeed(p.userId),
    status: p.status,
    side: p.side,
    position: p.position,
    isOrganizer: p.userId === g.organizerUserId,
    queuedAt: p.queuedAt.toISOString(),
    message: manager || p.userId === viewerId ? p.message : "",
    selfLevel: p.userId === viewerId ? p.selfLevel : null,
  }));
}

export async function gameDetail(db: DbOrTx, id: string, viewerId: string, origin?: Point | null): Promise<GameDetail> {
  const g = await loadGame(db, id);
  const [summary] = await loadGameSummaries(db, [id], viewerId, origin);
  const manager = summary!.canManage;
  const players = await playerDTOs(db, g, ["in", "waitlist"], viewerId, manager);
  const requests = manager ? await playerDTOs(db, g, ["requested", "invited"], viewerId, manager) : [];
  // the viewer always sees their own pending row
  if (!manager && (summary!.myStatus === "requested" || summary!.myStatus === "invited")) {
    requests.push(...(await playerDTOs(db, g, [summary!.myStatus], viewerId, false)).filter((p) => p.userId === viewerId));
  }
  let reservation: GameDetail["reservation"] = null;
  if (g.reservationId) {
    const [r] = await db.select({ id: pitchReservations.id, status: pitchReservations.status }).from(pitchReservations).where(eq(pitchReservations.id, g.reservationId));
    reservation = r ? { id: r.id, status: r.status } : null;
  }
  return {
    ...summary!,
    note: g.note,
    createdAt: g.createdAt.toISOString(),
    players,
    requests,
    reservation,
    split: { saved: players.some((p) => p.status === "in" && p.side !== null), seed: g.splitSeed },
    seriesId: g.seriesId,
    rsvp: await rsvpOf(db, g.id, viewerId, manager),
  };
}

export const needDTO = (n: typeof gameNeeds.$inferSelect): GameNeedDTO => ({
  id: n.id, positions: n.positions, count: n.count, note: n.note, expiresAt: n.expiresAt.toISOString(), createdAt: n.createdAt.toISOString(), notified: n.notified,
});

/** Open, unexpired "need a player" posts by game id. */
export async function openNeeds(db: DbOrTx, gameIds: string[], now = new Date()): Promise<Map<string, GameNeedDTO>> {
  const out = new Map<string, GameNeedDTO>();
  if (!gameIds.length) return out;
  const rows = await db.select().from(gameNeeds).where(and(inArray(gameNeeds.gameId, gameIds), eq(gameNeeds.status, "open"), gt(gameNeeds.expiresAt, now)));
  for (const r of rows) out.set(r.gameId, needDTO(r));
  return out;
}

/** Weekly RSVP: counts for managers, the viewer's own answer when they were asked. Null when nobody was asked. */
export async function rsvpOf(db: DbOrTx, gameId: string, viewerId: string, manager: boolean): Promise<GameRsvpDTO | null> {
  const rows = await db
    .select({ userId: gameRsvps.userId, answer: gameRsvps.answer, status: gamePlayers.status })
    .from(gameRsvps)
    .leftJoin(gamePlayers, and(eq(gamePlayers.gameId, gameRsvps.gameId), eq(gamePlayers.userId, gameRsvps.userId)))
    .where(eq(gameRsvps.gameId, gameId));
  if (!rows.length) return null;
  // "in" = currently in, waitlisted or asked to join (whatever they answered); "out" = said out and not in
  const isIn = (r: (typeof rows)[number]) => r.status === "in" || r.status === "waitlist" || r.status === "requested";
  const mineRow = rows.find((r) => r.userId === viewerId);
  const mine: GameRsvpDTO["mine"] = !mineRow ? null : isIn(mineRow) ? "in" : mineRow.answer === "out" ? "out" : "pending";
  if (!manager && !mine) return null;
  const nIn = rows.filter(isIn).length;
  const nOut = rows.filter((r) => !isIn(r) && r.answer === "out").length;
  return { counts: manager ? { asked: rows.length, in: nIn, out: nOut, noReply: rows.length - nIn - nOut } : null, mine };
}
