// v2 Phase B — casual groups (docs/API_GROUPS_GAMES.md). Every write: one transaction + emitPlay.
import { randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import {
  AddGroupMemberBody, CreateGroupBody, GroupJoinRequestBody, GroupMemberParams, GroupRequestParams, JoinGroupByCodeBody, NearbyGroupsQuery,
  CoachUserBody, PatchGroupBody, RequestActionBody, SetGroupRoleBody, TransferOwnershipBody, deriveShortCode, err, round3, type GroupSummary,
} from "@pw/contracts";
import { games, groupJoinRequests, groupMembers, groups, shareLinks, users } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { hideDemo, notDemo } from "../../lib/settings.ts";
import { pointSql } from "../play/common.ts";
import { gameAudience, gameUrl, gameVars } from "../games/service.ts";
import {
  addGroupMember, assertClubFree, assignCoach, generateGroupInviteCode, groupDetail, groupMemberIds, groupOrganizerIds, groupRoleOf, inviteUrl, liveGroup,
  loadGroupSummaries, notifyOf, requireGroupOrganizer, userRefs,
} from "./service.ts";

const groupUrl = (id: string) => `/play/groups/${id}`;

export default async function groupRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;
  const detail = (id: string, viewer: string) => groupDetail(db, id, viewer, deps.config.publicBaseUrl);

  app.post("/groups", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, CreateGroupBody);
    const id = await retryTx(db, async (tx) => {
      const [u] = await tx.select({ home: users.homeGeom, label: users.homeLabel }).from(users).where(eq(users.id, me.id));
      const home = b.home ?? u?.home ?? null;
      const label = b.homeLabel ?? u?.label ?? null;
      if (!home || !label) throw err("VALIDATION", "Set a home area for the group (home + homeLabel)");
      if (b.kind === "club") await assertClubFree(tx, me.id, null);
      const [g] = await tx
        .insert(groups)
        .values({
          name: b.name, shortCode: b.shortCode ?? deriveShortCode(b.name), crestSeed: randomInt(1, 2 ** 31 - 1),
          homeGeom: { lat: round3(home.lat), lng: round3(home.lng) }, homeLabel: label, visibility: b.visibility, kind: b.kind,
          description: b.description, inviteCode: generateGroupInviteCode(), createdBy: me.id,
        })
        .returning({ id: groups.id });
      await tx.insert(groupMembers).values({ groupId: g!.id, userId: me.id, role: "organizer" });
      await emitPlay(tx, { kind: "group.created", userIds: [me.id], groupIds: [g!.id] });
      return g!.id;
    });
    return reply.code(201).send(await detail(id, me.id));
  });

  app.get("/groups/nearby", async (req): Promise<GroupSummary[]> => {
    const me = requireUser(req);
    const q = query(req, NearbyGroupsQuery);
    const origin = pointSql(q);
    const hide = await hideDemo(db);
    const rows = await db
      .select({ id: groups.id })
      .from(groups)
      .where(
        and(
          isNull(groups.deletedAt),
          eq(groups.hidden, false),
          notDemo(hide, groups.isDemo),
          eq(groups.visibility, "public"),
          sql`ST_DWithin(${groups.homeGeom}, ${origin}, ${q.radiusKm * 1000})`,
          q.q ? sql`${groups.name} ilike ${`%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`}` : undefined,
        ),
      )
      .orderBy(sql`ST_Distance(${groups.homeGeom}, ${origin})`, asc(groups.name))
      .limit(q.limit);
    return loadGroupSummaries(db, rows.map((r) => r.id), me.id, { lat: q.lat, lng: q.lng });
  });

  app.get("/groups/mine", async (req): Promise<GroupSummary[]> => {
    const me = requireUser(req);
    const rows = await db
      .select({ id: groups.id })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groupMembers.userId, me.id), isNull(groups.deletedAt)))
      .orderBy(asc(groups.name));
    return loadGroupSummaries(db, rows.map((r) => r.id), me.id);
  });

  app.get("/groups/:id", async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return detail(id, me.id);
  });

  app.patch("/groups/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchGroupBody);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, id, true);
      await requireGroupOrganizer(tx, id, me.id);
      const patch: Partial<typeof groups.$inferInsert> = {};
      if (b.name !== undefined) patch.name = b.name;
      if (b.shortCode !== undefined) patch.shortCode = b.shortCode;
      if (b.visibility !== undefined) patch.visibility = b.visibility;
      if (b.description !== undefined) patch.description = b.description;
      if (b.homeLabel !== undefined) patch.homeLabel = b.homeLabel;
      if (b.home !== undefined) patch.homeGeom = { lat: round3(b.home.lat), lng: round3(b.home.lng) };
      if (b.kind !== undefined && b.kind !== g.kind) {
        // casual → club ("we liked it, make it a real team"): every member must be free of other club teams
        if (b.kind === "club") for (const u of await groupMemberIds(tx, [id])) await assertClubFree(tx, u, id);
        patch.kind = b.kind;
      }
      if (Object.keys(patch).length) await tx.update(groups).set(patch).where(eq(groups.id, id));
      await emitPlay(tx, { kind: "group.updated", userIds: await groupMemberIds(tx, [id]), groupIds: [id] });
    });
    return detail(id, me.id);
  });

  app.delete("/groups/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return retryTx(db, async (tx) => {
      const g = await liveGroup(tx, id, true);
      await requireGroupOrganizer(tx, id, me.id, true);
      const members = await groupMemberIds(tx, [id]);
      await tx.update(groups).set({ deletedAt: new Date() }).where(eq(groups.id, id));
      await tx.update(groupJoinRequests).set({ status: "cancelled", respondedAt: new Date() }).where(and(eq(groupJoinRequests.groupId, id), eq(groupJoinRequests.status, "pending")));
      // the group's upcoming games are cancelled (players are told)
      const upcoming = await tx
        .select()
        .from(games)
        .where(and(eq(games.groupId, id), inArray(games.status, ["scheduled", "full"]), gte(games.startsAt, new Date())));
      for (const gm of upcoming) {
        const audience = await gameAudience(tx, gm);
        await tx.update(games).set({ status: "cancelled", updatedAt: new Date() }).where(eq(games.id, gm.id));
        await emitPlay(tx, {
          kind: "game.cancelled", userIds: audience, gameId: gm.id, groupIds: [id],
          notify: notifyOf("game.cancelled", audience.filter((u) => u !== me.id), { ...gameVars(gm), reason: "" }, gameUrl(gm.id)),
        });
      }
      await emitPlay(tx, { kind: "group.deleted", userIds: members, groupIds: [id] });
      return { deleted: true, id: g.id, cancelledGames: upcoming.length };
    });
  });

  // ── membership ────────────────────────────────────────────────────────────
  app.post("/groups/:id/join-requests", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { message } = body(req, GroupJoinRequestBody);
    const out = await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, id);
      if (await groupRoleOf(tx, id, me.id)) throw err("ALREADY_MEMBER", "Already a member of this group");
      if (g.kind === "club") await assertClubFree(tx, me.id, id);
      const [existing] = await tx
        .select({ id: groupJoinRequests.id, status: groupJoinRequests.status, message: groupJoinRequests.message })
        .from(groupJoinRequests)
        .where(and(eq(groupJoinRequests.groupId, id), eq(groupJoinRequests.userId, me.id), eq(groupJoinRequests.status, "pending")));
      if (existing) return existing;
      const [r] = await tx
        .insert(groupJoinRequests)
        .values({ groupId: id, userId: me.id, message })
        .returning({ id: groupJoinRequests.id, status: groupJoinRequests.status, message: groupJoinRequests.message });
      const organizers = await groupOrganizerIds(tx, [id]);
      const name = (await userRefs(tx, [me.id])).get(me.id)?.displayName ?? "";
      await emitPlay(tx, {
        kind: "group.joinRequest", userIds: [me.id, ...organizers], groupIds: [id],
        notify: notifyOf("group.joinRequest", organizers, { name, group: g.name }, groupUrl(id)),
      });
      return r!;
    });
    return reply.code(201).send(out);
  });

  app.delete("/groups/:id/join-requests", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return retryTx(db, async (tx) => {
      const rows = await tx
        .update(groupJoinRequests)
        .set({ status: "cancelled", respondedAt: new Date() })
        .where(and(eq(groupJoinRequests.groupId, id), eq(groupJoinRequests.userId, me.id), eq(groupJoinRequests.status, "pending")))
        .returning({ id: groupJoinRequests.id });
      if (!rows.length) throw err("NOT_FOUND", "No pending request");
      await emitPlay(tx, { kind: "group.joinRequest.cancelled", userIds: [me.id, ...(await groupOrganizerIds(tx, [id]))], groupIds: [id] });
      return { id: rows[0]!.id, status: "cancelled" };
    });
  });

  app.post("/groups/:id/join-requests/:requestId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const p = params(req, GroupRequestParams);
    const { action } = body(req, RequestActionBody);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, p.id, true);
      await requireGroupOrganizer(tx, p.id, me.id);
      const [r] = await tx.select().from(groupJoinRequests).where(and(eq(groupJoinRequests.id, p.requestId), eq(groupJoinRequests.groupId, p.id))).for("update");
      if (!r) throw err("NOT_FOUND", "Join request not found");
      if (r.status !== "pending") throw err("INVALID_STATE", "Request already answered");
      if (action === "accept") await addGroupMember(tx, g, r.userId, "player");
      await tx
        .update(groupJoinRequests)
        .set({ status: action === "accept" ? "accepted" : "declined", respondedAt: new Date(), respondedBy: me.id })
        .where(eq(groupJoinRequests.id, r.id));
      await emitPlay(tx, {
        kind: `group.joinRequest.${action}`,
        userIds: [r.userId, ...(await groupMemberIds(tx, [p.id]))],
        groupIds: [p.id],
        notify: notifyOf(action === "accept" ? "group.requestApproved" : "group.requestDeclined", [r.userId], { group: g.name }, groupUrl(p.id)),
      });
    });
    return detail(p.id, me.id);
  });

  /** Organizer adds a player directly (user id from people search / nearby). */
  app.post("/groups/:id/members", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { userId } = body(req, AddGroupMemberBody);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, id, true);
      await requireGroupOrganizer(tx, id, me.id);
      const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
      if (!u) throw err("NOT_FOUND", "User not found");
      await addGroupMember(tx, g, userId, "player");
      await emitPlay(tx, {
        kind: "group.memberAdded", userIds: await groupMemberIds(tx, [id]), groupIds: [id],
        notify: notifyOf("group.added", [userId], { group: g.name }, groupUrl(id)),
      });
    });
    return reply.code(201).send(await detail(id, me.id));
  });

  /** Organizer assigns a coach: an existing user (from people search) joins as co-organizer with the coach role. */
  app.post("/groups/:id/coaches", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { userId } = body(req, CoachUserBody);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, id, true);
      await requireGroupOrganizer(tx, id, me.id);
      if (!(await assignCoach(tx, g, userId))) return;
      await emitPlay(tx, {
        kind: "group.promoted", userIds: await groupMemberIds(tx, [id]), groupIds: [id],
        notify: notifyOf("group.promoted", [userId], { group: g.name }, groupUrl(id)),
      });
    });
    return reply.code(201).send(await detail(id, me.id));
  });

  app.delete("/groups/:id/members/:userId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const p = params(req, GroupMemberParams);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, p.id, true);
      const myRole = await requireGroupOrganizer(tx, p.id, me.id);
      const target = await groupRoleOf(tx, p.id, p.userId);
      if (!target) throw err("NOT_FOUND", "Not a member of this group");
      if (target === "organizer") throw err("LAST_ORGANIZER", "The organizer cannot be removed — transfer ownership first");
      if (target === "co_organizer" && myRole !== "organizer") throw err("NOT_ORGANIZER", "Only the organizer can remove a co-organizer");
      const audience = await groupMemberIds(tx, [p.id]);
      await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
      await emitPlay(tx, {
        kind: "group.memberRemoved", userIds: audience, groupIds: [p.id],
        notify: p.userId === me.id ? null : notifyOf("group.removed", [p.userId], { group: g.name }, groupUrl(p.id)),
      });
    });
    return detail(p.id, me.id);
  });

  app.post("/groups/:id/leave", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return retryTx(db, async (tx) => {
      await liveGroup(tx, id, true);
      const role = await groupRoleOf(tx, id, me.id);
      if (!role) throw err("FORBIDDEN", "You are not a member of this group");
      const audience = await groupMemberIds(tx, [id]);
      const others = audience.filter((u) => u !== me.id);
      let newOrganizer: string | null = null;
      let deleted = false;
      if (role === "organizer") {
        if (!others.length) deleted = true;
        else {
          // hand over to the longest-serving co-organizer; with none left the organizer must transfer explicitly
          const [co] = await tx
            .select({ userId: groupMembers.userId })
            .from(groupMembers)
            .where(and(eq(groupMembers.groupId, id), eq(groupMembers.role, "co_organizer")))
            .orderBy(asc(groupMembers.joinedAt))
            .limit(1);
          if (!co) throw err("LEADER_MUST_TRANSFER", "Transfer ownership before leaving");
          newOrganizer = co.userId;
        }
      }
      await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, me.id)));
      if (newOrganizer) await tx.update(groupMembers).set({ role: "organizer" }).where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, newOrganizer)));
      if (deleted) {
        await tx.update(groups).set({ deletedAt: new Date() }).where(eq(groups.id, id));
        await tx.update(groupJoinRequests).set({ status: "cancelled", respondedAt: new Date() }).where(and(eq(groupJoinRequests.groupId, id), eq(groupJoinRequests.status, "pending")));
      }
      const [g] = await tx.select({ name: groups.name }).from(groups).where(eq(groups.id, id));
      await emitPlay(tx, {
        kind: deleted ? "group.deleted" : "group.left", userIds: audience, groupIds: [id],
        notify: newOrganizer ? notifyOf("group.ownership", [newOrganizer], { group: g?.name ?? "" }, groupUrl(id)) : null,
      });
      return { left: true, groupDeleted: deleted, newOrganizerId: newOrganizer };
    });
  });

  app.post("/groups/join", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { inviteCode } = body(req, JoinGroupByCodeBody);
    const id = await retryTx(db, async (tx) => {
      const [g] = await tx.select().from(groups).where(and(eq(groups.inviteCode, inviteCode), isNull(groups.deletedAt))).for("update");
      if (!g) throw err("NOT_FOUND", "Invite code not found");
      if (await groupRoleOf(tx, g.id, me.id)) return g.id; // idempotent: following the link again is fine
      await addGroupMember(tx, g, me.id, "player");
      await emitPlay(tx, { kind: "group.joined", userIds: await groupMemberIds(tx, [g.id]), groupIds: [g.id] });
      return g.id;
    });
    return detail(id, me.id);
  });

  app.patch("/groups/:id/members/:userId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const p = params(req, GroupMemberParams);
    const { role } = body(req, SetGroupRoleBody);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, p.id, true);
      await requireGroupOrganizer(tx, p.id, me.id, true);
      const target = await groupRoleOf(tx, p.id, p.userId);
      if (!target) throw err("NOT_FOUND", "Not a member of this group");
      if (target === "organizer") throw err("LAST_ORGANIZER", "Use transfer-ownership to change the organizer");
      if (target === role) return;
      await tx.update(groupMembers).set({ role }).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
      await emitPlay(tx, {
        kind: role === "co_organizer" ? "group.promoted" : "group.demoted", userIds: await groupMemberIds(tx, [p.id]), groupIds: [p.id],
        notify: role === "co_organizer" ? notifyOf("group.promoted", [p.userId], { group: g.name }, groupUrl(p.id)) : null,
      });
    });
    return detail(p.id, me.id);
  });

  app.post("/groups/:id/transfer-ownership", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { userId } = body(req, TransferOwnershipBody);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, id, true);
      await requireGroupOrganizer(tx, id, me.id, true);
      if (userId === me.id) throw err("BAD_REQUEST", "You already organize this group");
      if (!(await groupRoleOf(tx, id, userId))) throw err("BAD_REQUEST", "That user is not a member of this group");
      // demote first: at most one organizer per group (partial unique index)
      await tx.update(groupMembers).set({ role: "co_organizer" }).where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, me.id)));
      await tx.update(groupMembers).set({ role: "organizer" }).where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, userId)));
      await emitPlay(tx, {
        kind: "group.ownership", userIds: await groupMemberIds(tx, [id]), groupIds: [id],
        notify: notifyOf("group.ownership", [userId], { group: g.name }, groupUrl(id)),
      });
    });
    return detail(id, me.id);
  });

  app.get("/groups/:id/invite", async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const g = await liveGroup(db, id);
    if (!(await groupRoleOf(db, id, me.id))) throw err("FORBIDDEN", "Members only");
    return { inviteCode: g.inviteCode, inviteUrl: inviteUrl(deps.config.publicBaseUrl, g.inviteCode) };
  });

  app.post("/groups/:id/invite/regenerate", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const code = await retryTx(db, async (tx) => {
      await liveGroup(tx, id, true);
      await requireGroupOrganizer(tx, id, me.id);
      const inviteCode = generateGroupInviteCode();
      await tx.update(groups).set({ inviteCode }).where(eq(groups.id, id));
      // short links that joined the group stop working too (new ones are made on the next share)
      await tx.delete(shareLinks).where(and(eq(shareLinks.kind, "group"), eq(shareLinks.targetId, id), eq(shareLinks.grantsJoin, true)));
      await emitPlay(tx, { kind: "group.inviteRegenerated", userIds: await groupMemberIds(tx, [id]), groupIds: [id] });
      return inviteCode;
    });
    return { inviteCode: code, inviteUrl: inviteUrl(deps.config.publicBaseUrl, code) };
  });
}
