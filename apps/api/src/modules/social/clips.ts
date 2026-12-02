// Video clips: links to YouTube / TikTok / Instagram / anything, attached to a finished pickup game, a league match,
// or (admin) nothing — "classic" historic moments.
//  - who posts: a player who was "in" the game; coaches/organizers of the game's group (and the game organizer);
//    coaches and group organizers on league matches; admins anywhere;
//  - players' clips start pending (seen by the game's players and the group) and go public after 3 likes from others
//    or approval by a coach/organizer of the group or an admin; moderators' own clips are public at once;
//  - moderators approve / hide / delete; authors delete their own; anyone signed in can report (POST /reports).
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  CLIP_PUBLIC_LIKES, ClipPermissionQuery, ClipsQuery, CreateClipBody, PatchClipBody, err, parseClipUrl,
  type ClipDTO, type ClipLikeDTO, type ClipPermissionDTO, type ClipsPage, type Role,
} from "@pw/contracts";
import { clipLikes, clips, clipTags, gamePlayers, games, groupMembers, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { body, IdParam, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { hideDemo, notDemo } from "../../lib/settings.ts";
import { retryTx } from "../../lib/tx.ts";
import { emitNotification } from "../../lib/events.ts";
import { ClipAccess, finishedGame, leagueMatchExists, toClipDTOs, type ClipRow, type Viewer } from "./service.ts";

type Target = { gameId: string | null; groupId: string | null; leagueMatchId: string | null };

/**
 * May `viewer` add a clip to this target, and is it public straight away? Throws NOT_FOUND / INVALID_STATE for a
 * missing or unfinished game.
 */
export async function clipPermission(
  db: DbOrTx,
  viewer: NonNullable<Viewer>,
  t: { gameId?: string | undefined; leagueMatchId?: string | undefined },
): Promise<ClipPermissionDTO & { target: Target }> {
  const access = new ClipAccess(db, viewer);
  if (t.gameId) {
    const [g] = await db
      .select({ id: games.id, groupId: games.groupId, status: games.status, finished: sql<boolean>`${finishedGame(games)}` })
      .from(games)
      .where(eq(games.id, t.gameId));
    if (!g || g.status === "cancelled") throw err("NOT_FOUND", "Game not found");
    const target: Target = { gameId: g.id, groupId: g.groupId, leagueMatchId: null };
    if (!g.finished) throw err("INVALID_STATE", "Clips can be added once the game has finished");
    if (await access.canModerate(target)) return { canPost: true, publishesNow: true, target };
    if ((await access.game(g.id)).playedIn) return { canPost: true, publishesNow: false, target };
    return { canPost: false, publishesNow: false, target };
  }
  if (t.leagueMatchId) {
    if (!leagueMatchExists(t.leagueMatchId)) throw err("NOT_FOUND", "Match not found");
    const target: Target = { gameId: null, groupId: null, leagueMatchId: t.leagueMatchId };
    if (viewer.role === "admin" || viewer.role === "coach") return { canPost: true, publishesNow: true, target };
    const [org] = await db
      .select({ g: groupMembers.groupId })
      .from(groupMembers)
      .where(and(eq(groupMembers.userId, viewer.id), inArray(groupMembers.role, ["organizer", "co_organizer"])))
      .limit(1);
    return { canPost: !!org, publishesNow: !!org, target };
  }
  const target: Target = { gameId: null, groupId: null, leagueMatchId: null };
  return { canPost: viewer.role === "admin", publishesNow: viewer.role === "admin", target };
}

/** Recounts likes; a pending clip with CLIP_PUBLIC_LIKES likes from people other than its author goes public. */
async function recountLikes(tx: DbOrTx, clipId: string): Promise<ClipRow> {
  const [c] = await tx.select().from(clips).where(eq(clips.id, clipId)).for("update");
  if (!c) throw err("NOT_FOUND", "Clip not found");
  const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(clipLikes).where(eq(clipLikes.clipId, clipId));
  const [{ others } = { others: 0 }] = await tx
    .select({ others: sql<number>`count(*)::int` })
    .from(clipLikes)
    .where(and(eq(clipLikes.clipId, clipId), c.createdBy ? ne(clipLikes.userId, c.createdBy) : undefined));
  const status = c.status === "pending" && Number(others) >= CLIP_PUBLIC_LIKES ? "public" : c.status;
  const [u] = await tx.update(clips).set({ likesCount: Number(n), status }).where(eq(clips.id, clipId)).returning();
  if (c.status === "pending" && status === "public") await notifyClipPublic(tx, u!, null);
  return u!;
}

const clipUrl = (c: ClipRow) => (c.gameId ? `/play/games/${c.gameId}` : c.leagueMatchId ? `/play/league/matches/${c.leagueMatchId}` : "/discover");

/** Tells the author their clip went public (by likes, or approved by someone else). */
export async function notifyClipPublic(tx: DbOrTx, c: ClipRow, approverId: string | null): Promise<void> {
  if (!c.createdBy || c.createdBy === approverId) return;
  await emitNotification(tx, {
    kind: "clip.public", userIds: [c.createdBy],
    titleKey: approverId ? "notify:clip.approvedTitle" : "notify:clip.publicTitle", bodyKey: "notify:clip.body",
    vars: { title: c.title }, url: clipUrl(c), gameId: c.gameId, groupIds: c.groupId ? [c.groupId] : [],
  });
}

export default async function clipRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;
  const viewerOf = (u: { id: string; role: Role } | null): Viewer => (u ? { id: u.id, role: u.role } : null);

  async function loadVisible(id: string, access: ClipAccess): Promise<ClipRow> {
    const [c] = await db.select().from(clips).where(eq(clips.id, id));
    if (!c || !(await access.canView(c))) throw err("NOT_FOUND", "Clip not found");
    return c;
  }
  const one = async (c: ClipRow, access: ClipAccess): Promise<ClipDTO> => (await toClipDTOs(db, [c], access))[0]!;

  app.get("/clips", async (req): Promise<ClipsPage> => {
    const q = query(req, ClipsQuery);
    const access = new ClipAccess(db, viewerOf(req.user));
    const hide = await hideDemo(db);
    const where = and(
      notDemo(hide, clips.isDemo),
      q.gameId ? eq(clips.gameId, q.gameId) : undefined,
      q.leagueMatchId ? eq(clips.leagueMatchId, q.leagueMatchId) : undefined,
      q.scope === "public" ? and(eq(clips.status, "public"), eq(clips.isClassic, false)) : undefined,
      q.scope === "classic" ? and(eq(clips.status, "public"), eq(clips.isClassic, true)) : undefined,
      // without a game/match/scope only public clips are listed
      !q.gameId && !q.leagueMatchId && !q.scope ? eq(clips.status, "public") : undefined,
    );
    // over-fetch a little: rows the viewer cannot see are dropped
    const rows = await db.select().from(clips).where(where).orderBy(desc(clips.createdAt), desc(clips.id)).limit(q.limit + 1).offset(q.offset);
    const more = rows.length > q.limit;
    const visible: ClipRow[] = [];
    for (const r of rows.slice(0, q.limit)) if (await access.canView(r)) visible.push(r);
    return { items: await toClipDTOs(db, visible, access), nextOffset: more ? q.offset + q.limit : null };
  });

  app.get("/clips/permission", async (req): Promise<ClipPermissionDTO> => {
    const me = requireUser(req);
    const q = query(req, ClipPermissionQuery);
    try {
      const p = await clipPermission(db, { id: me.id, role: me.role }, q);
      return { canPost: p.canPost, publishesNow: p.publishesNow };
    } catch {
      return { canPost: false, publishesNow: false };
    }
  });

  app.get("/clips/:id", async (req): Promise<ClipDTO> => {
    const { id } = params(req, IdParam);
    const access = new ClipAccess(db, viewerOf(req.user));
    return one(await loadVisible(id, access), access);
  });

  app.post("/clips", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, CreateClipBody);
    if (b.gameId && b.leagueMatchId) throw err("VALIDATION", "A clip belongs to a game or a league match, not both");
    const viewer = { id: me.id, role: me.role };
    const perm = await clipPermission(db, viewer, b);
    if (!perm.canPost) throw err("FORBIDDEN", "You cannot add a clip here");
    if (b.classic && me.role !== "admin") throw err("FORBIDDEN", "Only admins mark classic clips");
    const parsed = parseClipUrl(b.url)!;
    const tagged = [...new Set(b.taggedUserIds)];
    if (tagged.length) {
      const found = await db.select({ id: users.id }).from(users).where(inArray(users.id, tagged));
      if (found.length !== tagged.length) throw err("VALIDATION", "Unknown tagged player");
      // on a game, only people who played in it can be tagged
      if (perm.target.gameId) {
        const inGame = await db
          .select({ id: gamePlayers.userId })
          .from(gamePlayers)
          .where(and(eq(gamePlayers.gameId, perm.target.gameId), eq(gamePlayers.status, "in"), inArray(gamePlayers.userId, tagged)));
        if (inGame.length !== tagged.length) throw err("VALIDATION", "Only players of this game can be tagged");
      }
    }
    const row = await db.transaction(async (tx) => {
      const [c] = await tx
        .insert(clips)
        .values({
          url: b.url, provider: parsed.provider, title: b.title, createdBy: me.id, ...perm.target,
          status: perm.publishesNow ? "public" : "pending",
          approvedBy: perm.publishesNow ? me.id : null,
          approvedAt: perm.publishesNow ? new Date() : null,
          isClassic: !!b.classic, isDemo: me.isDemo,
        })
        .returning();
      if (tagged.length) await tx.insert(clipTags).values(tagged.map((userId) => ({ clipId: c!.id, userId })));
      return c!;
    });
    return reply.code(201).send(await one(row, new ClipAccess(db, viewer)));
  });

  /** status (approve = public, hide, back to pending) — moderators · classic — admins · title — author or moderator. */
  app.patch("/clips/:id", { config: writeLimit }, async (req): Promise<ClipDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchClipBody);
    const access = new ClipAccess(db, { id: me.id, role: me.role });
    const c = await loadVisible(id, access);
    const mod = await access.canModerate(c);
    if (b.status !== undefined && !mod) throw err("FORBIDDEN", "Only coaches, organizers and admins can approve or hide clips");
    if (b.classic !== undefined && me.role !== "admin") throw err("FORBIDDEN", "Only admins mark classic clips");
    if (b.title !== undefined && !mod && c.createdBy !== me.id) throw err("FORBIDDEN", "Only the author can rename this clip");
    const set: Partial<typeof clips.$inferInsert> = {};
    if (b.title !== undefined) set.title = b.title;
    if (b.classic !== undefined) set.isClassic = b.classic;
    if (b.status !== undefined && b.status !== c.status) {
      set.status = b.status;
      if (b.status === "public") Object.assign(set, { approvedBy: me.id, approvedAt: new Date() });
    }
    const u = !Object.keys(set).length
      ? c
      : await db.transaction(async (tx) => {
          const [row] = await tx.update(clips).set(set).where(eq(clips.id, id)).returning();
          if (c.status !== "public" && row!.status === "public") await notifyClipPublic(tx, row!, me.id);
          return row!;
        });
    return one(u, access);
  });

  app.delete("/clips/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const access = new ClipAccess(db, { id: me.id, role: me.role });
    const c = await loadVisible(id, access);
    if (c.createdBy !== me.id && !(await access.canModerate(c))) throw err("FORBIDDEN", "You cannot delete this clip");
    await db.delete(clips).where(eq(clips.id, id));
    return { deleted: true, id };
  });

  const like = (on: boolean) => async (req: FastifyRequest): Promise<ClipLikeDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const access = new ClipAccess(db, { id: me.id, role: me.role });
    const c = await loadVisible(id, access);
    if (c.status === "hidden") throw err("INVALID_STATE", "This clip is hidden");
    const u = await retryTx(db, async (tx) => {
      if (on) await tx.insert(clipLikes).values({ clipId: id, userId: me.id }).onConflictDoNothing();
      else await tx.delete(clipLikes).where(and(eq(clipLikes.clipId, id), eq(clipLikes.userId, me.id)));
      return recountLikes(tx, id);
    });
    return { id, likes: u.likesCount, likedByMe: on, status: u.status };
  };
  app.post("/clips/:id/like", { config: writeLimit }, like(true));
  app.delete("/clips/:id/like", { config: writeLimit }, like(false));
}
