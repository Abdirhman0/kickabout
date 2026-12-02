// Admin console (/you/admin): people & roles, coach assignment, reports & content moderation, demo content.
// Every route is guarded by requireRole("admin").
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  AdminClipsQuery, AdminGroupsQuery, AdminReportsQuery, AdminUsersQuery, CoachGroupBody, ContentParams, DeleteDemoBody, HideContentBody, PatchAppSettingsBody,
  SetUserRoleBody, err, type AdminGroupRef, type AdminReportDTO, type AdminUserDTO, type AdminUsersPage, type AdminUserGroupDTO, type AppSettingsDTO,
  type AdminClipDTO, type ContentType, type DemoCountsDTO,
} from "@pw/contracts";
import {
  amTeams, chatMessages, clips, games, groupJoinRequests, groupMembers, groups, pitches, places, reports, users, type DbOrTx,
} from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireRole } from "../../lib/session.ts";
import { hideDemo, setHideDemo } from "../../lib/settings.ts";
import { retryTx } from "../../lib/tx.ts";
import { assignCoach, groupMemberIds, groupRoleOf, liveGroup, userRefs } from "../groups/service.ts";
import { ClipAccess, toClipDTOs } from "../social/service.ts";
import { z } from "zod";

const admin = (req: FastifyRequest) => requireRole(req, "admin");
const escLike = (s: string) => `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
const UserGroupParams = z.object({ id: z.string().uuid(), groupId: z.string().uuid() });
/** Demo users that may be removed: never admins, never the acting admin. */
// Demo accounts go, demo admins included (their password is the public demo one) — except the admin doing it, so
// at least one admin always remains.
const removableDemoUser = (me: string) => and(eq(users.isDemo, true), ne(users.id, me));

export async function demoCounts(db: DbOrTx, me: string): Promise<DemoCountsDTO> {
  const n = async (q: Promise<{ n: number }[]>) => Number((await q)[0]?.n ?? 0);
  const c = {
    users: await n(db.select({ n: count() }).from(users).where(removableDemoUser(me))),
    groups: await n(db.select({ n: count() }).from(groups).where(eq(groups.isDemo, true))),
    games: await n(db.select({ n: count() }).from(games).where(eq(games.isDemo, true))),
    pitches: await n(db.select({ n: count() }).from(pitches).where(eq(pitches.isDemo, true))),
    teams: await n(db.select({ n: count() }).from(amTeams).where(eq(amTeams.isDemo, true))),
    places: await n(db.select({ n: count() }).from(places).where(eq(places.isDemo, true))),
  };
  return { ...c, total: c.users + c.groups + c.games + c.pitches + c.teams + c.places };
}

/**
 * Deletes every is_demo row in FK-safe order (one transaction). Non-demo rows that merely point at demo rows are
 * kept: their references are nulled by the schema (set null) or, for memberships, cascade away.
 */
export async function deleteDemoContent(tx: DbOrTx, me: string): Promise<void> {
  await tx.delete(clips).where(eq(clips.isDemo, true));
  await tx.delete(games).where(eq(games.isDemo, true));
  await tx.delete(groups).where(eq(groups.isDemo, true));
  await tx.delete(places).where(eq(places.isDemo, true));
  // demo teams first: their matches/challenges cascade away with them. Matches or challenges that involve a real
  // team stay, and so does the demo pitch they are booked on (it stays flagged demo, so the hide switch still hides it).
  await tx.delete(amTeams).where(eq(amTeams.isDemo, true));
  const demoPitches = (
    await tx
      .select({ id: pitches.id })
      .from(pitches)
      .where(
        and(
          eq(pitches.isDemo, true),
          sql`not exists (select 1 from pitch_fields f where f.pitch_id = ${pitches.id} and (
            exists (select 1 from am_matches m where m.field_id = f.id) or exists (select 1 from am_challenges c where c.field_id = f.id)))`,
        ),
      )
  ).map((p) => p.id);
  if (demoPitches.length) {
    await tx.execute(sql`delete from search_demand_log where result_pitch_ids && ${sql.raw(`ARRAY[${demoPitches.map((id) => `'${id}'`).join(",")}]::uuid[]`)}`);
    await tx.delete(pitches).where(inArray(pitches.id, demoPitches));
  }
  await tx.delete(users).where(removableDemoUser(me));
}

const contentPath = (type: string, id: string): string | null =>
  ({ game: `/play/games/${id}`, group: `/play/groups/${id}`, pitch: `/play/pitches/${id}`, team: `/play/teams/${id}`, user: `/play/players/${id}`, match: `/play/matches/${id}` })[type] ?? null;

async function contentInfo(db: DbOrTx, type: ContentType, id: string): Promise<{ label: string; hidden: boolean; path?: string | null } | null> {
  if (type === "clip") {
    const [c] = await db.select({ title: clips.title, status: clips.status, gameId: clips.gameId, leagueMatchId: clips.leagueMatchId }).from(clips).where(eq(clips.id, id));
    if (!c) return null;
    const path = c.gameId ? `/play/games/${c.gameId}` : c.leagueMatchId ? `/play/league/matches/${c.leagueMatchId}` : null;
    return { label: c.title, hidden: c.status === "hidden", path };
  }
  if (type === "message") {
    const [m] = await db
      .select({ body: chatMessages.body, hidden: chatMessages.hidden, deletedAt: chatMessages.deletedAt, gameId: chatMessages.gameId, groupId: chatMessages.groupId })
      .from(chatMessages)
      .where(eq(chatMessages.id, id));
    if (!m) return null;
    const path = m.gameId ? `/play/games/${m.gameId}` : `/play/groups/${m.groupId}`;
    return { label: m.deletedAt ? "—" : m.body.length > 80 ? `${m.body.slice(0, 79)}…` : m.body, hidden: m.hidden || !!m.deletedAt, path };
  }
  if (type === "game") {
    const [g] = await db.select({ title: games.title, place: games.placeName, hidden: games.hidden }).from(games).where(eq(games.id, id));
    return g ? { label: g.title || g.place, hidden: g.hidden } : null;
  }
  if (type === "group") {
    const [g] = await db.select({ name: groups.name, hidden: groups.hidden }).from(groups).where(and(eq(groups.id, id), isNull(groups.deletedAt)));
    return g ? { label: g.name, hidden: g.hidden } : null;
  }
  const [p] = await db.select({ name: places.name, hidden: places.hidden }).from(places).where(eq(places.id, id));
  return p ? { label: p.name, hidden: p.hidden } : null;
}

const groupRef = (g: typeof groups.$inferSelect): AdminGroupRef => ({
  id: g.id, name: g.name, shortCode: g.shortCode, crestSeed: g.crestSeed, homeLabel: g.homeLabel, hidden: g.hidden, isDemo: g.isDemo,
});

export default async function adminRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  // ── people & roles ────────────────────────────────────────────────────────
  app.get("/admin/users", async (req): Promise<AdminUsersPage> => {
    admin(req);
    const q = query(req, AdminUsersQuery);
    const where = and(
      q.q ? or(ilike(users.displayName, escLike(q.q)), ilike(sql`${users.email}::text`, escLike(q.q))) : undefined,
      q.role ? eq(users.role, q.role) : undefined,
    );
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users).where(where);
    const rows = await db
      .select({
        id: users.id, email: users.email, displayName: users.displayName, role: users.role, isDemo: users.isDemo, createdAt: users.createdAt,
        groupCount: sql<number>`(select count(*)::int from group_members m where m.user_id = "users"."id")`,
      })
      .from(users)
      .where(where)
      .orderBy(asc(users.displayName), asc(users.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    const items: AdminUserDTO[] = rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), groupCount: Number(r.groupCount) }));
    return { items, total: Number(n), page: q.page, pageSize: q.pageSize };
  });

  app.patch("/admin/users/:id", { config: writeLimit }, async (req): Promise<AdminUserDTO> => {
    admin(req);
    const { id } = params(req, IdParam);
    const { role } = body(req, SetUserRoleBody);
    await retryTx(db, async (tx) => {
      const [u] = await tx.select({ role: users.role }).from(users).where(eq(users.id, id)).for("update");
      if (!u) throw err("NOT_FOUND", "User not found");
      if (u.role === "admin" && role !== "admin") {
        // lock the admin rows so two admins cannot demote each other at once
        const others = await tx.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), ne(users.id, id))).for("update");
        if (!others.length) throw err("LAST_ADMIN", "The last admin cannot be demoted");
      }
      await tx.update(users).set({ role }).where(eq(users.id, id));
    });
    const [r] = await db
      .select({
        id: users.id, email: users.email, displayName: users.displayName, role: users.role, isDemo: users.isDemo, createdAt: users.createdAt,
        groupCount: sql<number>`(select count(*)::int from group_members m where m.user_id = "users"."id")`,
      })
      .from(users)
      .where(eq(users.id, id));
    return { ...r!, createdAt: r!.createdAt.toISOString(), groupCount: Number(r!.groupCount) };
  });

  app.get("/admin/users/:id/groups", async (req): Promise<AdminUserGroupDTO[]> => {
    admin(req);
    const { id } = params(req, IdParam);
    const rows = await db
      .select({ g: groups, role: groupMembers.role })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groupMembers.userId, id), isNull(groups.deletedAt)))
      .orderBy(asc(groups.name));
    return rows.map((r) => ({ ...groupRef(r.g), role: r.role }));
  });

  /** Coach assignment: attach the user to a group as co-organizer (player accounts become coaches). */
  app.post("/admin/users/:id/groups", { config: writeLimit }, async (req, reply) => {
    admin(req);
    const { id } = params(req, IdParam);
    const { groupId } = body(req, CoachGroupBody);
    await retryTx(db, async (tx) => {
      const g = await liveGroup(tx, groupId, true);
      if (await assignCoach(tx, g, id, true)) await emitPlay(tx, { kind: "group.promoted", userIds: await groupMemberIds(tx, [groupId]), groupIds: [groupId] });
    });
    return reply.code(201).send({ ok: true });
  });

  app.delete("/admin/users/:id/groups/:groupId", { config: writeLimit }, async (req) => {
    admin(req);
    const p = params(req, UserGroupParams);
    await retryTx(db, async (tx) => {
      const role = await groupRoleOf(tx, p.groupId, p.id);
      if (!role) throw err("NOT_FOUND", "Not a member of this group");
      if (role === "organizer") throw err("LAST_ORGANIZER", "The organizer cannot be removed — transfer ownership first");
      const audience = await groupMemberIds(tx, [p.groupId]);
      await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, p.groupId), eq(groupMembers.userId, p.id)));
      await emitPlay(tx, { kind: "group.memberRemoved", userIds: audience, groupIds: [p.groupId] });
    });
    return { removed: true };
  });

  app.get("/admin/groups", async (req): Promise<AdminGroupRef[]> => {
    admin(req);
    const q = query(req, AdminGroupsQuery);
    const rows = await db.select().from(groups).where(and(isNull(groups.deletedAt), ilike(groups.name, escLike(q.q)))).orderBy(asc(groups.name)).limit(q.limit);
    return rows.map(groupRef);
  });

  // ── reports & content ─────────────────────────────────────────────────────
  app.get("/admin/reports", async (req): Promise<AdminReportDTO[]> => {
    admin(req);
    const q = query(req, AdminReportsQuery);
    const rows = await db.select().from(reports).orderBy(desc(reports.createdAt)).limit(q.limit);
    const refs = await userRefs(db, rows.map((r) => r.reporterUserId));
    const out: AdminReportDTO[] = [];
    for (const r of rows) {
      const ct = ContentParams.shape.type.safeParse(r.targetType);
      const info = ct.success ? await contentInfo(db, ct.data, r.targetId).catch(() => null) : null;
      out.push({
        id: r.id, reporter: r.reporterUserId ? refs.get(r.reporterUserId) ?? null : null, targetType: r.targetType, targetId: r.targetId, reason: r.reason,
        createdAt: r.createdAt.toISOString(),
        target: {
          contentType: ct.success ? ct.data : null,
          label: info?.label ?? null,
          exists: ct.success ? !!info : true,
          hidden: info?.hidden ?? null,
          path: info?.path !== undefined ? info.path : ct.success && !info ? null : ct.success && ct.data === "place" ? null : contentPath(r.targetType, r.targetId),
        },
      });
    }
    return out;
  });

  app.post("/admin/content/:type/:id/hide", { config: writeLimit }, async (req) => {
    admin(req);
    const p = params(req, ContentParams);
    const { hidden } = body(req, HideContentBody);
    if (p.type === "clip") {
      const done = await db.update(clips).set({ status: hidden ? "hidden" : "public" }).where(eq(clips.id, p.id)).returning({ id: clips.id });
      if (!done.length) throw err("NOT_FOUND", "Not found");
      return { id: p.id, type: p.type, hidden };
    }
    if (p.type === "message") {
      const done = await db.update(chatMessages).set({ hidden }).where(eq(chatMessages.id, p.id)).returning({ id: chatMessages.id });
      if (!done.length) throw err("NOT_FOUND", "Not found");
      return { id: p.id, type: p.type, hidden };
    }
    const table = p.type === "game" ? games : p.type === "group" ? groups : places;
    const done = await db.update(table).set({ hidden }).where(eq(table.id, p.id)).returning({ id: table.id });
    if (!done.length) throw err("NOT_FOUND", "Not found");
    return { id: p.id, type: p.type, hidden };
  });

  app.delete("/admin/content/:type/:id", { config: writeLimit }, async (req) => {
    const me = admin(req);
    const p = params(req, ContentParams);
    await retryTx(db, async (tx) => {
      if (p.type === "game") {
        const [g] = await tx.delete(games).where(eq(games.id, p.id)).returning({ id: games.id, groupId: games.groupId });
        if (!g) throw err("NOT_FOUND", "Game not found");
        await emitPlay(tx, { kind: "game.deleted", userIds: [me.id], gameId: g.id, groupIds: g.groupId ? [g.groupId] : [] });
      } else if (p.type === "group") {
        // same soft delete as the organizer's: the page goes away, upcoming games are cancelled
        const g = await liveGroup(tx, p.id, true);
        const members = await groupMemberIds(tx, [g.id]);
        await tx.update(groups).set({ deletedAt: new Date() }).where(eq(groups.id, g.id));
        await tx.update(groupJoinRequests).set({ status: "cancelled", respondedAt: new Date() }).where(and(eq(groupJoinRequests.groupId, g.id), eq(groupJoinRequests.status, "pending")));
        await tx
          .update(games)
          .set({ status: "cancelled", updatedAt: new Date() })
          .where(and(eq(games.groupId, g.id), inArray(games.status, ["scheduled", "full"]), gte(games.startsAt, new Date())));
        await emitPlay(tx, { kind: "group.deleted", userIds: members, groupIds: [g.id] });
      } else if (p.type === "clip") {
        const done = await tx.delete(clips).where(eq(clips.id, p.id)).returning({ id: clips.id });
        if (!done.length) throw err("NOT_FOUND", "Clip not found");
      } else if (p.type === "message") {
        const done = await tx.update(chatMessages).set({ deletedAt: new Date(), deletedBy: me.id }).where(eq(chatMessages.id, p.id)).returning({ id: chatMessages.id });
        if (!done.length) throw err("NOT_FOUND", "Message not found");
      } else {
        const done = await tx.delete(places).where(eq(places.id, p.id)).returning({ id: places.id });
        if (!done.length) throw err("NOT_FOUND", "Place not found");
      }
    });
    return { deleted: true, type: p.type, id: p.id };
  });

  // ── clips queue ───────────────────────────────────────────────────────────
  /** pending: waiting for approval · reported: has reports and is not hidden · hidden · all */
  app.get("/admin/clips", async (req): Promise<AdminClipDTO[]> => {
    const me = admin(req);
    const q = query(req, AdminClipsQuery);
    const reported = sql`exists(select 1 from reports r where r.target_type = 'clip' and r.target_id = ${clips.id}::text)`;
    const where =
      q.filter === "pending" ? eq(clips.status, "pending")
      : q.filter === "hidden" ? eq(clips.status, "hidden")
      : q.filter === "reported" ? and(reported, ne(clips.status, "hidden"))
      : undefined;
    const rows = await db.select().from(clips).where(where).orderBy(desc(clips.createdAt)).limit(q.limit);
    const dtos = await toClipDTOs(db, rows, new ClipAccess(db, { id: me.id, role: me.role }));
    const reps = rows.length
      ? await db
          .select({ id: reports.targetId, reason: reports.reason, at: reports.createdAt })
          .from(reports)
          .where(and(eq(reports.targetType, "clip"), inArray(reports.targetId, rows.map((r) => r.id))))
          .orderBy(desc(reports.createdAt))
      : [];
    return dtos.map((d) => {
      const mine = reps.filter((r) => r.id === d.id);
      return { ...d, reports: mine.length, lastReportReason: mine[0]?.reason ?? null };
    });
  });

  // ── settings & demo content ───────────────────────────────────────────────
  app.get("/admin/settings", async (req): Promise<AppSettingsDTO> => {
    admin(req);
    return { hideDemo: await hideDemo(db) };
  });

  app.put("/admin/settings", { config: writeLimit }, async (req): Promise<AppSettingsDTO> => {
    const me = admin(req);
    const b = body(req, PatchAppSettingsBody);
    await setHideDemo(db, b.hideDemo, me.id);
    return { hideDemo: await hideDemo(db) };
  });

  app.get("/admin/demo", async (req): Promise<DemoCountsDTO> => {
    const me = admin(req);
    return demoCounts(db, me.id);
  });

  app.post("/admin/demo/delete", { config: writeLimit }, async (req) => {
    const me = admin(req);
    body(req, DeleteDemoBody); // { confirm: "DELETE" }
    const deleted = await retryTx(db, async (tx) => {
      const before = await demoCounts(tx, me.id);
      await deleteDemoContent(tx, me.id);
      await emitPlay(tx, { kind: "demo.deleted", userIds: [me.id] });
      return before;
    });
    return { deleted, remaining: await demoCounts(db, me.id) };
  });
}
