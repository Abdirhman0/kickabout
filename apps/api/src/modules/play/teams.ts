import { retryTx } from "../../lib/tx.ts";
import { randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import {
  AcceptDeclineBody, BlockTeamBody, CreateTeamBody, INVITE_ALPHABET, JoinByCodeBody, NearbyQuery, PatchTeamBody, ReportBody,
  TransferLeadershipBody, areaPoint, err, roundDistanceKm, round3, type AmTeamDetail, type AmTeamSummary,
} from "@pw/contracts";
import { amBlocks, amChallenges, amJoinRequests, amTeamMembers, amTeams, reports, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { hideDemo, notDemo } from "../../lib/settings.ts";
import { displayNames, emitPlay, myMembership, notifyOf, pointSql, requireLeader, teamLeaderIds, teamMemberIds } from "./common.ts";

export function generateInviteCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  return s;
}

async function userHome(db: DbOrTx, userId: string) {
  const [u] = await db.select({ home: users.homeGeom, label: users.homeLabel }).from(users).where(eq(users.id, userId));
  return u ?? null;
}

/** Full team view for a viewer (roster, invite code and join requests only for members/leaders). */
export async function teamDetail(db: DbOrTx, teamId: string, viewerId: string): Promise<AmTeamDetail> {
  const viewerHome = (await userHome(db, viewerId))?.home ?? null;
  const distExpr = viewerHome ? sql<number>`ST_Distance(${amTeams.homeGeom}, ${pointSql(viewerHome)}) / 1000` : sql<null>`null`;
  const [t] = await db
    .select({
      id: amTeams.id, name: amTeams.name, shortCode: amTeams.shortCode, crestSeed: amTeams.crestSeed, preferredFormat: amTeams.preferredFormat,
      homeLabel: amTeams.homeLabel, homeGeom: amTeams.homeGeom, bio: amTeams.bio, leaderUserId: amTeams.leaderUserId, inviteCode: amTeams.inviteCode,
      deletedAt: amTeams.deletedAt, dist: distExpr,
    })
    .from(amTeams)
    .where(eq(amTeams.id, teamId));
  if (!t) throw err("NOT_FOUND", "Team not found");
  const memberRows = await db
    .select({ userId: amTeamMembers.userId, role: amTeamMembers.role, joinedAt: amTeamMembers.joinedAt, displayName: users.displayName })
    .from(amTeamMembers)
    .innerJoin(users, eq(users.id, amTeamMembers.userId))
    .where(eq(amTeamMembers.teamId, teamId))
    .orderBy(asc(amTeamMembers.joinedAt));
  const mine = memberRows.find((m) => m.userId === viewerId);
  const isLeader = mine?.role === "leader";
  const joinRequests = isLeader
    ? await db
        .select({ id: amJoinRequests.id, userId: amJoinRequests.userId, displayName: users.displayName, createdAt: amJoinRequests.createdAt })
        .from(amJoinRequests)
        .innerJoin(users, eq(users.id, amJoinRequests.userId))
        .where(and(eq(amJoinRequests.teamId, teamId), eq(amJoinRequests.status, "pending")))
    : [];
  const [myReq] = await db
    .select({ id: amJoinRequests.id, status: amJoinRequests.status })
    .from(amJoinRequests)
    .where(and(eq(amJoinRequests.teamId, teamId), eq(amJoinRequests.userId, viewerId), eq(amJoinRequests.status, "pending")));
  const myTeam = await myMembership(db, viewerId);
  const blocked = myTeam
    ? (await db.select().from(amBlocks).where(and(eq(amBlocks.teamId, myTeam.teamId), eq(amBlocks.blockedTeamId, teamId)))).length > 0
    : false;
  return {
    id: t.id,
    name: t.name,
    shortCode: t.shortCode,
    crestSeed: t.crestSeed,
    preferredFormat: t.preferredFormat,
    homeLabel: t.homeLabel,
    memberCount: memberRows.length,
    distanceKm: t.dist === null || t.dist === undefined ? null : roundDistanceKm(Number(t.dist)),
    areaPoint: areaPoint(t.homeGeom),
    isMine: !!mine,
    bio: t.bio,
    leaderUserId: t.leaderUserId,
    members: mine ? memberRows.map((m) => ({ userId: m.userId, displayName: m.displayName, role: m.role, joinedAt: m.joinedAt.toISOString() })) : [],
    inviteCode: mine ? t.inviteCode : null,
    myRole: mine?.role ?? null,
    joinRequests: joinRequests.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    myJoinRequest: myReq ?? null,
    blockedByMe: blocked,
    deleted: !!t.deletedAt,
  };
}

async function addMember(tx: DbOrTx, teamId: string, userId: string, role: "leader" | "member") {
  if (await myMembership(tx, userId)) throw err("ALREADY_IN_TEAM", "Leave your current team first");
  // stale membership of a soft-deleted team frees the user
  await tx.delete(amTeamMembers).where(eq(amTeamMembers.userId, userId));
  await tx.insert(amTeamMembers).values({ teamId, userId, role });
}

async function liveTeam(db: DbOrTx, id: string) {
  const [t] = await db.select().from(amTeams).where(and(eq(amTeams.id, id), isNull(amTeams.deletedAt)));
  if (!t) throw err("NOT_FOUND", "Team not found");
  return t;
}

export default async function teamRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  app.post("/am/teams", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, CreateTeamBody);
    const id = await retryTx(db, async (tx) => {
      if (await myMembership(tx, me.id)) throw err("ALREADY_IN_TEAM", "Leave your current team first");
      const h = await userHome(tx, me.id);
      const home = b.home ?? h?.home;
      const label = b.homeLabel ?? h?.label;
      if (!home || !label) throw err("VALIDATION", "Set a home area first");
      const [t] = await tx
        .insert(amTeams)
        .values({
          name: b.name, shortCode: b.shortCode, crestSeed: randomInt(1, 2 ** 31 - 1), leaderUserId: me.id,
          homeGeom: { lat: round3(home.lat), lng: round3(home.lng) }, homeLabel: label, preferredFormat: b.preferredFormat, bio: b.bio,
          inviteCode: generateInviteCode(),
        })
        .returning({ id: amTeams.id });
      await addMember(tx, t!.id, me.id, "leader");
      await emitPlay(tx, { kind: "team.created", userIds: [me.id], teamIds: [t!.id] });
      return t!.id;
    });
    return reply.code(201).send(await teamDetail(db, id, me.id));
  });

  app.get("/am/teams/nearby", async (req) => {
    const me = requireUser(req);
    const q = query(req, NearbyQuery);
    const origin = pointSql(q);
    const hide = await hideDemo(db);
    const rows = await db
      .select({
        id: amTeams.id, name: amTeams.name, shortCode: amTeams.shortCode, crestSeed: amTeams.crestSeed, preferredFormat: amTeams.preferredFormat,
        homeLabel: amTeams.homeLabel, homeGeom: amTeams.homeGeom,
        dist: sql<number>`ST_Distance(${amTeams.homeGeom}, ${origin}) / 1000`,
        memberCount: sql<number>`(select count(*)::int from am_team_members m where m.team_id = ${amTeams.id})`,
        isMine: sql<boolean>`exists(select 1 from am_team_members m where m.team_id = ${amTeams.id} and m.user_id = ${me.id})`,
      })
      .from(amTeams)
      .where(
        and(
          isNull(amTeams.deletedAt),
          notDemo(hide, amTeams.isDemo),
          sql`ST_DWithin(${amTeams.homeGeom}, ${origin}, ${q.radiusKm * 1000})`,
          q.format ? eq(amTeams.preferredFormat, q.format) : undefined,
        ),
      )
      .orderBy(sql`ST_Distance(${amTeams.homeGeom}, ${origin})`)
      .limit(100);
    const out: AmTeamSummary[] = rows.map((r) => ({
      id: r.id, name: r.name, shortCode: r.shortCode, crestSeed: r.crestSeed, preferredFormat: r.preferredFormat, homeLabel: r.homeLabel,
      memberCount: Number(r.memberCount), distanceKm: roundDistanceKm(Number(r.dist)), areaPoint: areaPoint(r.homeGeom), isMine: !!r.isMine,
    }));
    return out;
  });

  app.get("/am/teams/:id", async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return teamDetail(db, id, me.id);
  });

  app.patch("/am/teams/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchTeamBody);
    await retryTx(db, async (tx) => {
      await liveTeam(tx, id);
      await requireLeader(tx, me.id, id);
      const patch: Partial<typeof amTeams.$inferInsert> = {};
      if (b.name !== undefined) patch.name = b.name;
      if (b.shortCode !== undefined) patch.shortCode = b.shortCode;
      if (b.preferredFormat !== undefined) patch.preferredFormat = b.preferredFormat;
      if (b.bio !== undefined) patch.bio = b.bio;
      if (b.homeLabel !== undefined) patch.homeLabel = b.homeLabel;
      if (b.home !== undefined) patch.homeGeom = { lat: round3(b.home.lat), lng: round3(b.home.lng) };
      if (Object.keys(patch).length) await tx.update(amTeams).set(patch).where(eq(amTeams.id, id));
      await emitPlay(tx, { kind: "team.updated", userIds: await teamMemberIds(tx, [id]), teamIds: [id] });
    });
    return teamDetail(db, id, me.id);
  });

  app.post("/am/teams/:id/leave", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const result = await retryTx(db, async (tx) => {
      await liveTeam(tx, id);
      const m = await myMembership(tx, me.id);
      if (!m || m.teamId !== id) throw err("FORBIDDEN", "You are not a member of this team");
      const others = (await teamMemberIds(tx, [id])).filter((u) => u !== me.id);
      if (m.role === "leader" && others.length) throw err("LEADER_MUST_TRANSFER", "Transfer leadership before leaving");
      await tx.delete(amTeamMembers).where(and(eq(amTeamMembers.teamId, id), eq(amTeamMembers.userId, me.id)));
      let deleted = false;
      if (m.role === "leader") {
        // leader alone ⇒ soft delete; pending challenges and join requests die with it
        await tx.update(amTeams).set({ deletedAt: new Date(), leaderUserId: null }).where(eq(amTeams.id, id));
        await tx
          .update(amChallenges)
          .set({ status: "cancelled", respondedAt: new Date() })
          .where(and(eq(amChallenges.status, "pending"), or(eq(amChallenges.fromTeamId, id), eq(amChallenges.toTeamId, id))));
        await tx.update(amJoinRequests).set({ status: "cancelled" }).where(and(eq(amJoinRequests.teamId, id), eq(amJoinRequests.status, "pending")));
        deleted = true;
      }
      await emitPlay(tx, { kind: deleted ? "team.deleted" : "team.left", userIds: [me.id, ...others], teamIds: [id] });
      return { left: true, teamDeleted: deleted };
    });
    return result;
  });

  app.post("/am/teams/join", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { inviteCode } = body(req, JoinByCodeBody);
    const id = await retryTx(db, async (tx) => {
      const [t] = await tx.select().from(amTeams).where(and(eq(amTeams.inviteCode, inviteCode), isNull(amTeams.deletedAt)));
      if (!t) throw err("NOT_FOUND", "Invite code not found");
      await addMember(tx, t.id, me.id, "member");
      await tx.update(amJoinRequests).set({ status: "cancelled" }).where(and(eq(amJoinRequests.userId, me.id), eq(amJoinRequests.status, "pending")));
      await emitPlay(tx, { kind: "team.joined", userIds: await teamMemberIds(tx, [t.id]), teamIds: [t.id] });
      return t.id;
    });
    return teamDetail(db, id, me.id);
  });

  app.post("/am/teams/:id/join-requests", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const out = await retryTx(db, async (tx) => {
      const t = await liveTeam(tx, id);
      if (await myMembership(tx, me.id)) throw err("ALREADY_IN_TEAM", "Leave your current team first");
      const [existing] = await tx
        .select({ id: amJoinRequests.id })
        .from(amJoinRequests)
        .where(and(eq(amJoinRequests.teamId, id), eq(amJoinRequests.userId, me.id), eq(amJoinRequests.status, "pending")));
      if (existing) return existing;
      const [r] = await tx.insert(amJoinRequests).values({ teamId: id, userId: me.id }).returning({ id: amJoinRequests.id });
      const leaders = await teamLeaderIds(tx, [id]);
      const name = (await displayNames(tx, [me.id])).get(me.id) ?? "";
      await emitPlay(tx, {
        kind: "team.joinRequest",
        userIds: [me.id, ...leaders],
        teamIds: [id],
        notify: notifyOf("team.joinRequest", leaders, { name, team: t.name }, `/play`),
      });
      return r!;
    });
    return reply.code(201).send(out);
  });

  app.patch("/am/join-requests/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { action } = body(req, AcceptDeclineBody);
    return retryTx(db, async (tx) => {
      const [r] = await tx.select().from(amJoinRequests).where(eq(amJoinRequests.id, id));
      if (!r) throw err("NOT_FOUND", "Join request not found");
      await requireLeader(tx, me.id, r.teamId);
      if (r.status !== "pending") throw err("INVALID_STATE", "Request already answered");
      if (action === "accept") await addMember(tx, r.teamId, r.userId, "member");
      await tx.update(amJoinRequests).set({ status: action === "accept" ? "accepted" : "declined" }).where(eq(amJoinRequests.id, id));
      const [t] = await tx.select({ name: amTeams.name }).from(amTeams).where(eq(amTeams.id, r.teamId));
      await emitPlay(tx, {
        kind: `team.joinRequest.${action}`,
        userIds: [r.userId, ...(await teamMemberIds(tx, [r.teamId]))],
        teamIds: [r.teamId],
        notify: action === "accept" ? notifyOf("team.joinAccepted", [r.userId], { team: t?.name ?? "" }, "/play") : null,
      });
      return { id, status: action === "accept" ? "accepted" : "declined" };
    });
  });

  app.post("/am/teams/:id/transfer-leadership", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { userId } = body(req, TransferLeadershipBody);
    await retryTx(db, async (tx) => {
      await liveTeam(tx, id);
      await requireLeader(tx, me.id, id);
      if (userId === me.id) throw err("BAD_REQUEST", "You are already the leader");
      const [target] = await tx.select().from(amTeamMembers).where(and(eq(amTeamMembers.teamId, id), eq(amTeamMembers.userId, userId)));
      if (!target) throw err("BAD_REQUEST", "That user is not a member of this team");
      await tx.update(amTeamMembers).set({ role: "member" }).where(and(eq(amTeamMembers.teamId, id), eq(amTeamMembers.userId, me.id)));
      await tx.update(amTeamMembers).set({ role: "leader" }).where(and(eq(amTeamMembers.teamId, id), eq(amTeamMembers.userId, userId)));
      await tx.update(amTeams).set({ leaderUserId: userId }).where(eq(amTeams.id, id));
      await emitPlay(tx, { kind: "team.leaderChanged", userIds: await teamMemberIds(tx, [id]), teamIds: [id] });
    });
    return teamDetail(db, id, me.id);
  });

  app.post("/am/teams/:id/block", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { teamId } = body(req, BlockTeamBody);
    if (teamId === id) throw err("BAD_REQUEST", "A team cannot block itself");
    await retryTx(db, async (tx) => {
      await requireLeader(tx, me.id, id);
      await liveTeam(tx, teamId);
      await tx.insert(amBlocks).values({ teamId: id, blockedTeamId: teamId }).onConflictDoNothing();
      // pending challenges between the two teams are cancelled
      await tx
        .update(amChallenges)
        .set({ status: "cancelled", respondedAt: new Date() })
        .where(
          and(
            eq(amChallenges.status, "pending"),
            or(and(eq(amChallenges.fromTeamId, id), eq(amChallenges.toTeamId, teamId)), and(eq(amChallenges.fromTeamId, teamId), eq(amChallenges.toTeamId, id))),
          ),
        );
      await emitPlay(tx, { kind: "team.blocked", userIds: [me.id, ...(await teamLeaderIds(tx, [teamId]))], teamIds: [id, teamId] });
    });
    return { blocked: true };
  });

  app.delete("/am/teams/:id/block/:teamId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const p = params(req, IdParam.extend({ teamId: IdParam.shape.id }));
    await retryTx(db, async (tx) => {
      await requireLeader(tx, me.id, p.id);
      await tx.delete(amBlocks).where(and(eq(amBlocks.teamId, p.id), eq(amBlocks.blockedTeamId, p.teamId)));
      await emitPlay(tx, { kind: "team.unblocked", userIds: [me.id], teamIds: [p.id, p.teamId] });
    });
    return { blocked: false };
  });

  app.post("/reports", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, ReportBody);
    const [r] = await db.insert(reports).values({ reporterUserId: me.id, targetType: b.targetType, targetId: b.targetId, reason: b.reason }).returning({ id: reports.id });
    return reply.code(201).send({ id: r!.id });
  });

}
