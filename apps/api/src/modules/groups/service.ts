// Group helpers shared by the groups and games modules (v2 Phase B).
import { globalRole } from "../../lib/roles.ts";
import { randomInt } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  INVITE_ALPHABET, areaPoint, err, gamesNotifyKeys, hashSeed, roundDistanceKm, type GamesNotifyKind, type GroupDetail, type GroupRef,
  type GroupRole, type GroupSummary, type PositionHint, type UserRef,
} from "@pw/contracts";
import { games, groupJoinRequests, groupMembers, groups, playerProfiles, users, type DbOrTx } from "@pw/db";
import { pointSql } from "../play/common.ts";
import { loadGameSummaries } from "../games/service.ts";

export type GroupRow = typeof groups.$inferSelect;
type Point = { lat: number; lng: number };

export const avatarSeed = (userId: string) => hashSeed(`avatar:${userId}`);

export function generateGroupInviteCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  return s;
}

export function notifyOf(kind: GamesNotifyKind, userIds: string[], vars: Record<string, string | number>, url: string) {
  return { userIds: [...new Set(userIds)], kind, ...gamesNotifyKeys(kind), vars, url };
}

export async function userRefs(db: DbOrTx, ids: (string | null | undefined)[]): Promise<Map<string, UserRef>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, UserRef>();
  if (!uniq.length) return out;
  for (const r of await db.select({ id: users.id, n: users.displayName }).from(users).where(inArray(users.id, uniq))) {
    out.set(r.id, { userId: r.id, displayName: r.n, avatarSeed: avatarSeed(r.id) });
  }
  return out;
}

export async function profilePositions(db: DbOrTx, ids: string[]): Promise<Map<string, { positions: PositionHint[]; level: number | null }>> {
  const out = new Map<string, { positions: PositionHint[]; level: number | null }>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  const rows = await db.select().from(playerProfiles).where(inArray(playerProfiles.userId, uniq));
  for (const r of rows) out.set(r.userId, { positions: r.preferredPositions, level: r.selfLevel });
  return out;
}

export async function groupRefs(db: DbOrTx, ids: (string | null | undefined)[]): Promise<Map<string, GroupRef>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, GroupRef>();
  if (!uniq.length) return out;
  const rows = await db.select({ id: groups.id, name: groups.name, shortCode: groups.shortCode, crestSeed: groups.crestSeed }).from(groups).where(inArray(groups.id, uniq));
  for (const r of rows) out.set(r.id, r);
  return out;
}

export async function liveGroup(db: DbOrTx, id: string, lock = false): Promise<GroupRow> {
  const q = db.select().from(groups).where(and(eq(groups.id, id), isNull(groups.deletedAt)));
  const [g] = lock ? await q.for("update") : await q;
  if (!g) throw err("NOT_FOUND", "Group not found");
  return g;
}

export async function groupRoleOf(db: DbOrTx, groupId: string, userId: string): Promise<GroupRole | null> {
  const [m] = await db.select({ role: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  return m?.role ?? null;
}

/** organizer + co-organizers may manage; `ownerOnly` = the organizer alone. */
export async function requireGroupOrganizer(db: DbOrTx, groupId: string, userId: string, ownerOnly = false): Promise<GroupRole> {
  const role = await groupRoleOf(db, groupId, userId);
  if (role === "organizer" || (!ownerOnly && role === "co_organizer")) return role;
  // hierarchy: admin manages every group; a coach manages the groups they belong to (not owner-only actions)
  const account = await globalRole(db, userId);
  if (account === "admin") return "organizer";
  if (account === "coach" && role && !ownerOnly) return "co_organizer";
  throw err("NOT_ORGANIZER", ownerOnly ? "Only the group organizer can do this" : "Only organizers can do this");
}

export async function groupMemberIds(db: DbOrTx, groupIds: (string | null | undefined)[]): Promise<string[]> {
  const uniq = [...new Set(groupIds.filter((x): x is string => !!x))];
  if (!uniq.length) return [];
  const rows = await db.select({ userId: groupMembers.userId }).from(groupMembers).where(inArray(groupMembers.groupId, uniq));
  return [...new Set(rows.map((r) => r.userId))];
}

export async function groupOrganizerIds(db: DbOrTx, groupIds: (string | null | undefined)[]): Promise<string[]> {
  const uniq = [...new Set(groupIds.filter((x): x is string => !!x))];
  if (!uniq.length) return [];
  const rows = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(inArray(groupMembers.groupId, uniq), inArray(groupMembers.role, ["organizer", "co_organizer"])));
  return [...new Set(rows.map((r) => r.userId))];
}

/** Club groups keep the v1 rule: a user is in at most one (live) club group. Casual groups are unlimited. */
export async function assertClubFree(db: DbOrTx, userId: string, exceptGroupId: string | null): Promise<void> {
  const rows = await db
    .select({ id: groups.id })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(and(eq(groupMembers.userId, userId), eq(groups.kind, "club"), isNull(groups.deletedAt), exceptGroupId ? ne(groups.id, exceptGroupId) : undefined));
  if (rows.length) throw err("ALREADY_IN_CLUB", "This player is already in another club team");
}

export async function addGroupMember(tx: DbOrTx, g: GroupRow, userId: string, role: GroupRole = "player"): Promise<void> {
  if (await groupRoleOf(tx, g.id, userId)) throw err("ALREADY_MEMBER", "Already a member of this group");
  if (g.kind === "club") await assertClubFree(tx, userId, g.id);
  await tx.insert(groupMembers).values({ groupId: g.id, userId, role });
  await tx
    .update(groupJoinRequests)
    .set({ status: "accepted", respondedAt: new Date() })
    .where(and(eq(groupJoinRequests.groupId, g.id), eq(groupJoinRequests.userId, userId), eq(groupJoinRequests.status, "pending")));
}

/**
 * Coach assignment: the user becomes a co-organizer of the group. Only the admin path (`promoteAccount`) upgrades a
 * plain player account to the coach role. Owner/admin accounts keep their role. Returns false when the
 * user already managed the group.
 */
export async function assignCoach(tx: DbOrTx, g: GroupRow, userId: string, promoteAccount = false): Promise<boolean> {
  const [u] = await tx.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, userId));
  if (!u) throw err("NOT_FOUND", "User not found");
  // only an admin may change an account's role: a coach account manages every group it belongs to
  if (promoteAccount && u.role === "player") await tx.update(users).set({ role: "coach" }).where(eq(users.id, userId));
  const current = await groupRoleOf(tx, g.id, userId);
  if (current === "organizer" || current === "co_organizer") return false;
  if (current === "player") await tx.update(groupMembers).set({ role: "co_organizer" }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, userId)));
  else await addGroupMember(tx, g, userId, "co_organizer");
  return true;
}

export async function viewerHome(db: DbOrTx, userId: string): Promise<Point | null> {
  const [u] = await db.select({ home: users.homeGeom }).from(users).where(eq(users.id, userId));
  return u?.home ?? null;
}

/** Summaries for `ids` (order kept). Distance from `origin` (default: the viewer's home area). */
export async function loadGroupSummaries(db: DbOrTx, ids: string[], viewerId: string, origin?: Point | null): Promise<GroupSummary[]> {
  if (!ids.length) return [];
  const o = origin === undefined ? await viewerHome(db, viewerId) : origin;
  const now = new Date();
  const rows = await db
    .select({
      g: groups,
      dist: o ? sql<number>`ST_Distance(${groups.homeGeom}, ${pointSql(o)}) / 1000` : sql<null>`null`,
      memberCount: sql<number>`(select count(*)::int from group_members m where m.group_id = "groups"."id")`,
      myRole: sql<GroupRole | null>`(select m.role::text from group_members m where m.group_id = "groups"."id" and m.user_id = ${viewerId})`,
      nextGameAt: sql<string | null>`(select min(x.starts_at) from games x where (x.group_id = "groups"."id" or x.opponent_group_id = "groups"."id") and x.status in ('scheduled','full') and x.starts_at >= ${now.toISOString()}::timestamptz)`,
    })
    .from(groups)
    .where(inArray(groups.id, ids));
  const byId = new Map(rows.map((r) => [r.g.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    return [{
      id: r.g.id, name: r.g.name, shortCode: r.g.shortCode, crestSeed: r.g.crestSeed, kind: r.g.kind, visibility: r.g.visibility, homeLabel: r.g.homeLabel,
      areaPoint: areaPoint(r.g.homeGeom),
      distanceKm: r.dist === null || r.dist === undefined ? null : roundDistanceKm(Number(r.dist)),
      memberCount: Number(r.memberCount),
      myRole: r.myRole ?? null,
      nextGameAt: r.nextGameAt ? new Date(r.nextGameAt).toISOString() : null,
    }];
  });
}

export const inviteUrl = (base: string, code: string) => `${base.replace(/\/$/, "")}/play/groups/join/${code}`;

export async function groupDetail(db: DbOrTx, id: string, viewerId: string, publicBaseUrl: string): Promise<GroupDetail> {
  const [g] = await db.select().from(groups).where(eq(groups.id, id));
  if (!g) throw err("NOT_FOUND", "Group not found");
  const [summary] = await loadGroupSummaries(db, [id], viewerId);
  const memberRows = await db
    .select({ userId: groupMembers.userId, role: groupMembers.role, joinedAt: groupMembers.joinedAt, displayName: users.displayName, account: users.role })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(eq(groupMembers.groupId, id))
    .orderBy(sql`case ${groupMembers.role} when 'organizer' then 0 when 'co_organizer' then 1 else 2 end`, asc(groupMembers.joinedAt));
  const mine = memberRows.find((m) => m.userId === viewerId);
  const isOrganizer = mine?.role === "organizer" || mine?.role === "co_organizer";
  const showMembers = !!mine || g.visibility === "public";
  const profiles = showMembers ? await profilePositions(db, memberRows.map((m) => m.userId)) : new Map();
  const requests = isOrganizer
    ? await db
        .select({ id: groupJoinRequests.id, userId: groupJoinRequests.userId, displayName: users.displayName, message: groupJoinRequests.message, createdAt: groupJoinRequests.createdAt })
        .from(groupJoinRequests)
        .innerJoin(users, eq(users.id, groupJoinRequests.userId))
        .where(and(eq(groupJoinRequests.groupId, id), eq(groupJoinRequests.status, "pending")))
        .orderBy(asc(groupJoinRequests.createdAt))
    : [];
  const [myReq] = await db
    .select({ id: groupJoinRequests.id, status: groupJoinRequests.status, message: groupJoinRequests.message })
    .from(groupJoinRequests)
    .where(and(eq(groupJoinRequests.groupId, id), eq(groupJoinRequests.userId, viewerId), eq(groupJoinRequests.status, "pending")));
  const now = new Date();
  const since = new Date(now.getTime() - 3 * 3600e3);
  const ofGroup = or(eq(games.groupId, id), eq(games.opponentGroupId, id));
  const upcoming = await db
    .select({ id: games.id })
    .from(games)
    .where(and(ofGroup, inArray(games.status, ["scheduled", "full"]), gte(games.startsAt, since), mine ? undefined : eq(games.visibility, "public")))
    .orderBy(asc(games.startsAt))
    .limit(20);
  const [past] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(games)
    .where(and(ofGroup, or(eq(games.status, "done"), and(ne(games.status, "cancelled"), lt(games.startsAt, since)))));
  const organizer = memberRows.find((m) => m.role === "organizer");
  return {
    ...summary!,
    description: g.description,
    createdAt: g.createdAt.toISOString(),
    organizer: organizer ? { userId: organizer.userId, displayName: organizer.displayName, avatarSeed: avatarSeed(organizer.userId) } : null,
    members: showMembers
      ? memberRows.map((m) => ({
          userId: m.userId, displayName: m.displayName, avatarSeed: avatarSeed(m.userId), role: m.role, joinedAt: m.joinedAt.toISOString(),
          positions: (profiles.get(m.userId)?.positions ?? []) as PositionHint[],
          isCoach: m.account === "coach",
        }))
      : [],
    inviteCode: mine ? g.inviteCode : null,
    inviteUrl: mine ? inviteUrl(publicBaseUrl, g.inviteCode) : null,
    joinRequests: requests.map((r) => ({ ...r, avatarSeed: avatarSeed(r.userId), createdAt: r.createdAt.toISOString() })),
    myJoinRequest: myReq ?? null,
    upcomingGames: await loadGameSummaries(db, upcoming.map((x) => x.id), viewerId),
    pastGameCount: Number(past?.n ?? 0),
    deleted: !!g.deletedAt,
  };
}
