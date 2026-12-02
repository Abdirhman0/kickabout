// Social rules shared by follows, feed, clips and the player card.
import { and, count, eq, inArray, or, sql } from "drizzle-orm";
import { parseClipUrl, type ClipDTO, type PersonSocialDTO, type Role } from "@pw/contracts";
import { leagueData } from "@pw/league";
import { clipLikes, clips, clipTags, gamePlayers, games, groupMembers, userBlocks, userFollows, users, type DbOrTx } from "@pw/db";
import { userRefs } from "../groups/service.ts";

export type Viewer = { id: string; role: Role } | null;
export type ClipRow = typeof clips.$inferSelect;

/** SQL: game `g` is over (marked done, or past its end and not cancelled). */
export const finishedGame = (g: typeof games) =>
  sql`(${g.status} = 'done' or (${g.status} in ('scheduled', 'full') and ${g.startsAt} + make_interval(mins => ${g.durationMin}) <= now()))`;

/** Both were "in" the same finished game. */
export async function playedTogether(db: DbOrTx, a: string, b: string): Promise<boolean> {
  const rows = (await db.execute(sql`
    select 1 as ok
    from game_players pa
    join game_players pb on pb.game_id = pa.game_id and pb.user_id = ${b} and pb.status = 'in'
    join games g on g.id = pa.game_id
    where pa.user_id = ${a} and pa.status = 'in'
      and (g.status = 'done' or (g.status in ('scheduled', 'full') and g.starts_at + make_interval(mins => g.duration_min) <= now()))
    limit 1`)) as unknown as { ok: number }[];
  return rows.length > 0;
}

export async function blockBetween(db: DbOrTx, a: string, b: string): Promise<{ aBlockedB: boolean; bBlockedA: boolean }> {
  const rows = await db
    .select({ blocker: userBlocks.blockerId })
    .from(userBlocks)
    .where(or(and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)), and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a))));
  return { aBlockedB: rows.some((r) => r.blocker === a), bBlockedA: rows.some((r) => r.blocker === b) };
}

/** Why `follower` may not follow `target` (null = allowed). */
export async function followDenied(db: DbOrTx, follower: string, target: string): Promise<"blocked" | "privacy" | "self" | null> {
  if (follower === target) return "self";
  const b = await blockBetween(db, follower, target);
  if (b.aBlockedB || b.bBlockedA) return "blocked";
  const [u] = await db.select({ p: users.followPrivacy }).from(users).where(eq(users.id, target));
  if (u?.p === "played_with" && !(await playedTogether(db, follower, target))) return "privacy";
  return null;
}

export async function followCounts(db: DbOrTx, userId: string): Promise<{ followers: number; following: number }> {
  const [a] = await db.select({ n: count() }).from(userFollows).where(eq(userFollows.followeeId, userId));
  const [b] = await db.select({ n: count() }).from(userFollows).where(eq(userFollows.followerId, userId));
  return { followers: Number(a?.n ?? 0), following: Number(b?.n ?? 0) };
}

export async function personSocial(db: DbOrTx, targetId: string, viewerId: string | null): Promise<PersonSocialDTO> {
  const counts = await followCounts(db, targetId);
  if (!viewerId || viewerId === targetId) {
    return { ...counts, isFollowing: false, followsYou: false, canFollow: false, followBlockedReason: null, blockedByMe: false };
  }
  const rel = await db
    .select({ follower: userFollows.followerId })
    .from(userFollows)
    .where(or(and(eq(userFollows.followerId, viewerId), eq(userFollows.followeeId, targetId)), and(eq(userFollows.followerId, targetId), eq(userFollows.followeeId, viewerId))));
  const isFollowing = rel.some((r) => r.follower === viewerId);
  const followsYou = rel.some((r) => r.follower === targetId);
  const b = await blockBetween(db, viewerId, targetId);
  const denied = isFollowing ? null : await followDenied(db, viewerId, targetId);
  const reason = denied === "blocked" || denied === "privacy" ? denied : null;
  return { ...counts, isFollowing, followsYou, canFollow: !isFollowing && !denied, followBlockedReason: reason, blockedByMe: b.aBlockedB };
}

// ── clips ───────────────────────────────────────────────────────────────────

export const leagueMatchExists = (id: string) => leagueData.matches.some((m) => m.id === id);

/** Groups the user manages (organizer / co-organizer, or any group they belong to as a coach account). */
async function managedGroupIds(db: DbOrTx, viewer: NonNullable<Viewer>): Promise<Set<string>> {
  const rows = await db.select({ groupId: groupMembers.groupId, role: groupMembers.role }).from(groupMembers).where(eq(groupMembers.userId, viewer.id));
  return new Set(rows.filter((r) => r.role !== "player" || viewer.role === "coach").map((r) => r.groupId));
}

/** Per-request cache of what the viewer may see and moderate. */
export class ClipAccess {
  private managed: Promise<Set<string>> | null = null;
  private memberOf: Promise<Set<string>> | null = null;
  private gameCache = new Map<string, Promise<{ organizer: string | null; playedIn: boolean }>>();

  constructor(
    private db: DbOrTx,
    readonly viewer: Viewer,
  ) {}

  get isAdmin() {
    return this.viewer?.role === "admin";
  }

  managedGroups() {
    if (!this.viewer) return Promise.resolve(new Set<string>());
    return (this.managed ??= managedGroupIds(this.db, this.viewer));
  }

  memberGroups() {
    if (!this.viewer) return Promise.resolve(new Set<string>());
    const v = this.viewer;
    return (this.memberOf ??= this.db
      .select({ g: groupMembers.groupId })
      .from(groupMembers)
      .where(eq(groupMembers.userId, v.id))
      .then((rows) => new Set(rows.map((r) => r.g))));
  }

  game(gameId: string) {
    let p = this.gameCache.get(gameId);
    if (!p) {
      const v = this.viewer;
      p = (async () => {
        const [g] = await this.db.select({ organizer: games.organizerUserId }).from(games).where(eq(games.id, gameId));
        let playedIn = false;
        if (v) {
          const [me] = await this.db
            .select({ s: gamePlayers.status })
            .from(gamePlayers)
            .where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.userId, v.id), eq(gamePlayers.status, "in")));
          playedIn = !!me;
        }
        return { organizer: g?.organizer ?? null, playedIn };
      })();
      this.gameCache.set(gameId, p);
    }
    return p;
  }

  /** admin; a coach/organizer of the clip's group; the game's organizer; a coach account for league clips. */
  async canModerate(c: Pick<ClipRow, "groupId" | "gameId" | "leagueMatchId">): Promise<boolean> {
    if (!this.viewer) return false;
    if (this.isAdmin) return true;
    if (c.groupId && (await this.managedGroups()).has(c.groupId)) return true;
    if (c.gameId && (await this.game(c.gameId)).organizer === this.viewer.id) return true;
    if (c.leagueMatchId && this.viewer.role === "coach") return true;
    return false;
  }

  async canView(c: ClipRow): Promise<boolean> {
    if (c.status === "public") return true;
    if (!this.viewer) return false;
    if (c.createdBy === this.viewer.id) return true;
    if (await this.canModerate(c)) return true;
    if (c.status === "hidden") return false;
    // pending: the group and the game's players see it straight away
    if (c.groupId && (await this.memberGroups()).has(c.groupId)) return true;
    if (c.gameId && (await this.game(c.gameId)).playedIn) return true;
    return false;
  }
}

export async function toClipDTOs(db: DbOrTx, rows: ClipRow[], access: ClipAccess): Promise<ClipDTO[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const tags = await db.select().from(clipTags).where(inArray(clipTags.clipId, ids));
  const refs = await userRefs(db, [...rows.map((r) => r.createdBy), ...tags.map((t) => t.userId)]);
  const liked = access.viewer
    ? new Set(
        (await db.select({ id: clipLikes.clipId }).from(clipLikes).where(and(inArray(clipLikes.clipId, ids), eq(clipLikes.userId, access.viewer.id)))).map((r) => r.id),
      )
    : new Set<string>();
  const gameIds = [...new Set(rows.flatMap((r) => (r.gameId ? [r.gameId] : [])))];
  const gameRows = gameIds.length
    ? await db.select({ id: games.id, title: games.title, place: games.placeName, visibility: games.visibility, hidden: games.hidden }).from(games).where(inArray(games.id, gameIds))
    : [];
  // a private (invite-only) or admin-hidden game is named only to people who played in it
  const mine = access.viewer && gameIds.length
    ? new Set((await db.select({ id: gamePlayers.gameId }).from(gamePlayers).where(and(inArray(gamePlayers.gameId, gameIds), eq(gamePlayers.userId, access.viewer.id)))).map((r) => r.id))
    : new Set<string>();
  const gameTitle = new Map(gameRows.filter((g) => (g.visibility === "public" && !g.hidden) || mine.has(g.id)).map((g) => [g.id, g.title || g.place]));
  const out: ClipDTO[] = [];
  for (const r of rows) {
    const canModerate = await access.canModerate(r);
    out.push({
      id: r.id,
      url: r.url,
      provider: r.provider,
      embedUrl: parseClipUrl(r.url)?.embedUrl ?? null,
      title: r.title,
      createdBy: r.createdBy ? refs.get(r.createdBy) ?? null : null,
      createdAt: r.createdAt.toISOString(),
      game: r.gameId && gameTitle.has(r.gameId) ? { id: r.gameId, title: gameTitle.get(r.gameId) ?? "" } : null,
      groupId: r.groupId,
      leagueMatchId: r.leagueMatchId,
      status: r.status,
      isClassic: r.isClassic,
      likes: r.likesCount,
      likedByMe: liked.has(r.id),
      tagged: tags.filter((t) => t.clipId === r.id).flatMap((t) => (refs.get(t.userId) ? [refs.get(t.userId)!] : [])),
      canModerate,
      canDelete: canModerate || (!!access.viewer && access.viewer.id === r.createdBy),
    });
  }
  return out;
}
