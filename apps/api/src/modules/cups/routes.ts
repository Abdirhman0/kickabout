// Shared cups. The server owns the bracket: every score goes through @pw/league's model (setMatchScore → syncKnockout).
// Authority: admin & cup organizer edit everything; managers enter final scores; a team captain only REPORTS a score,
// which becomes final when the opposing captain or an organizer/manager confirms it (or both captains report the same).
import type { FastifyInstance } from "fastify";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  ClearScoreBody, CreateCupBody, CupMemberBody, CupReportDecisionBody, CupScoreBody, ImportCupBody, PatchCupBody, err,
  type CupMemberDTO, type CupPermissions, type CupReportDTO, type CupSummaryDTO,
} from "@pw/contracts";
import { createCup, isValidCup, setMatchScore, type Cup, type CupMatch } from "@pw/league/cup";
import { cupMembers, cups, cupScoreReports, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { requireUser, type SessionUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";

type CupRow = typeof cups.$inferSelect;
const MatchParams = z.object({ id: z.string().uuid(), matchId: z.string().min(1).max(64) });
const ReportParams = z.object({ id: z.string().uuid(), reportId: z.string().uuid() });
const MemberParams = z.object({ id: z.string().uuid(), userId: z.string().uuid() });

async function liveCup(db: DbOrTx, id: string, lock = false): Promise<CupRow> {
  const q = db.select().from(cups).where(and(eq(cups.id, id), isNull(cups.deletedAt)));
  const [c] = lock ? await q.for("update") : await q;
  if (!c) throw err("NOT_FOUND", "Cup not found");
  return c;
}

export async function cupPermissions(db: DbOrTx, cupId: string, user: SessionUser | null): Promise<CupPermissions> {
  if (!user) return { canEdit: false, canScore: false, captainOf: null };
  if (user.role === "admin") return { canEdit: true, canScore: true, captainOf: null };
  const [m] = await db.select().from(cupMembers).where(and(eq(cupMembers.cupId, cupId), eq(cupMembers.userId, user.id)));
  if (!m) return { canEdit: false, canScore: false, captainOf: null };
  return { canEdit: m.role === "organizer", canScore: m.role === "organizer" || m.role === "manager", captainOf: m.role === "captain" ? m.teamId : null };
}

const memberIds = async (db: DbOrTx, cupId: string) =>
  (await db.select({ id: cupMembers.userId }).from(cupMembers).where(eq(cupMembers.cupId, cupId))).map((r) => r.id);

function findMatch(cup: Cup, matchId: string): CupMatch {
  const m = cup.matches.find((x) => x.id === matchId);
  if (!m) throw err("NOT_FOUND", "Match not found");
  if (!m.homeId || !m.awayId) throw err("INVALID_STATE", "Both teams must be known before a score can be entered");
  return m;
}

/** Applies a score through the model and bumps the version. */
async function applyScore(tx: DbOrTx, row: CupRow, matchId: string, s: { homeGoals: number | null; awayGoals: number | null; homePens?: number | null; awayPens?: number | null }) {
  const next = setMatchScore(row.doc as Cup, matchId, s.homeGoals, s.awayGoals, s.homePens ?? null, s.awayPens ?? null);
  if (next === row.doc) throw err("VALIDATION", "Invalid score");
  await tx.update(cups).set({ doc: next, version: row.version + 1, updatedAt: new Date() }).where(eq(cups.id, row.id));
  await tx
    .update(cupScoreReports)
    .set({ status: "superseded", decidedAt: new Date() })
    .where(and(eq(cupScoreReports.cupId, row.id), eq(cupScoreReports.matchId, matchId), eq(cupScoreReports.status, "pending")));
  return next;
}

export default async function cupsRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  async function detail(id: string, user: SessionUser | null) {
    const row = await liveCup(db, id);
    const perms = await cupPermissions(db, id, user);
    const members: CupMemberDTO[] = (
      await db.select({ userId: cupMembers.userId, role: cupMembers.role, teamId: cupMembers.teamId, name: users.displayName }).from(cupMembers).innerJoin(users, eq(users.id, cupMembers.userId)).where(eq(cupMembers.cupId, id))
    ).map((m) => ({ userId: m.userId, name: m.name, role: m.role, teamId: m.teamId }));
    const reports: CupReportDTO[] = (
      await db
        .select({ r: cupScoreReports, name: users.displayName })
        .from(cupScoreReports)
        .leftJoin(users, eq(users.id, cupScoreReports.reportedBy))
        .where(and(eq(cupScoreReports.cupId, id), eq(cupScoreReports.status, "pending")))
        .orderBy(desc(cupScoreReports.createdAt))
    ).map(({ r, name }) => ({
      id: r.id, matchId: r.matchId, homeGoals: r.homeGoals, awayGoals: r.awayGoals, homePens: r.homePens, awayPens: r.awayPens,
      reporterTeamId: r.reporterTeamId, reportedBy: r.reportedBy && name ? { id: r.reportedBy, name } : null, createdAt: r.createdAt.toISOString(),
    }));
    return { id: row.id, version: row.version, cup: { ...(row.doc as Cup), id: row.id }, permissions: perms, members, reports };
  }

  app.get("/cups", async (req) => {
    const me = req.user;
    const rows = await db
      .select({ id: cups.id, name: cups.name, size: cups.size, updatedAt: cups.updatedAt, createdBy: cups.createdBy, creator: users.displayName })
      .from(cups)
      .leftJoin(users, eq(users.id, cups.createdBy))
      .where(isNull(cups.deletedAt))
      .orderBy(desc(cups.updatedAt))
      .limit(100);
    const mine = me ? new Set((await db.select({ id: cupMembers.cupId }).from(cupMembers).where(eq(cupMembers.userId, me.id))).map((r) => r.id)) : new Set<string>();
    return rows.map(
      (r): CupSummaryDTO => ({ id: r.id, name: r.name, size: r.size, updatedAt: r.updatedAt.toISOString(), createdBy: r.createdBy && r.creator ? { id: r.createdBy, name: r.creator } : null, mine: mine.has(r.id) }),
    );
  });

  app.get("/cups/:id", async (req) => detail(params(req, IdParam).id, req.user));

  const insertCup = async (me: SessionUser, cup: Cup) =>
    retryTx(db, async (tx) => {
      const [row] = await tx.insert(cups).values({ name: cup.name, size: cup.size, doc: cup, createdBy: me.id }).returning({ id: cups.id });
      await tx.insert(cupMembers).values({ cupId: row!.id, userId: me.id, role: "organizer" });
      return row!.id;
    });

  app.post("/cups", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, CreateCupBody);
    if (b.teamNames.length !== b.size) throw err("VALIDATION", `A ${b.size}-team cup needs exactly ${b.size} team names`);
    const id = await insertCup(me, createCup(b.name, b.teamNames, b.size));
    return reply.code(201).send(await detail(id, me));
  });

  app.post("/cups/import", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { cup } = body(req, ImportCupBody);
    if (!isValidCup(cup)) throw err("VALIDATION", "Not a valid cup");
    const id = await insertCup(me, cup);
    return reply.code(201).send(await detail(id, me));
  });

  app.patch("/cups/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchCupBody);
    await retryTx(db, async (tx) => {
      const row = await liveCup(tx, id, true);
      if (!(await cupPermissions(tx, id, me)).canEdit) throw err("FORBIDDEN", "Only the cup organizer can change the cup");
      await tx.update(cups).set({ name: b.name, doc: { ...(row.doc as Cup), name: b.name }, version: row.version + 1, updatedAt: new Date() }).where(eq(cups.id, id));
      await emitPlay(tx, { kind: "cup.changed", userIds: await memberIds(tx, id) });
    });
    return detail(id, me);
  });

  app.delete("/cups/:id", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    await retryTx(db, async (tx) => {
      await liveCup(tx, id, true);
      if (!(await cupPermissions(tx, id, me)).canEdit) throw err("FORBIDDEN", "Only the cup organizer can delete the cup");
      await tx.update(cups).set({ deletedAt: new Date() }).where(eq(cups.id, id));
      await emitPlay(tx, { kind: "cup.changed", userIds: await memberIds(tx, id) });
    });
    return reply.code(204).send();
  });

  // ── members (organizer) ─────────────────────────────────────────────────────
  app.post("/cups/:id/members", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, CupMemberBody);
    await retryTx(db, async (tx) => {
      const row = await liveCup(tx, id, true);
      if (!(await cupPermissions(tx, id, me)).canEdit) throw err("FORBIDDEN", "Only the cup organizer manages members");
      if (b.role === "captain" && !(row.doc as Cup).teams.some((t) => t.id === b.teamId)) throw err("VALIDATION", "Pick a team for the captain");
      const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, b.userId));
      if (!u) throw err("NOT_FOUND", "User not found");
      const [existing] = await tx.select().from(cupMembers).where(and(eq(cupMembers.cupId, id), eq(cupMembers.userId, b.userId)));
      if (existing?.role === "organizer") throw err("INVALID_STATE", "The organizer already has every right");
      if (b.role === "captain") await tx.delete(cupMembers).where(and(eq(cupMembers.cupId, id), eq(cupMembers.role, "captain"), eq(cupMembers.teamId, b.teamId!)));
      await tx
        .insert(cupMembers)
        .values({ cupId: id, userId: b.userId, role: b.role, teamId: b.role === "captain" ? b.teamId! : null })
        .onConflictDoUpdate({ target: [cupMembers.cupId, cupMembers.userId], set: { role: b.role, teamId: b.role === "captain" ? b.teamId! : null } });
      await emitPlay(tx, { kind: "cup.changed", userIds: [...(await memberIds(tx, id)), b.userId] });
    });
    return detail(id, me);
  });

  app.delete("/cups/:id/members/:userId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id, userId } = params(req, MemberParams);
    await retryTx(db, async (tx) => {
      await liveCup(tx, id, true);
      if (!(await cupPermissions(tx, id, me)).canEdit) throw err("FORBIDDEN", "Only the cup organizer manages members");
      const removed = await tx
        .delete(cupMembers)
        .where(and(eq(cupMembers.cupId, id), eq(cupMembers.userId, userId), inArray(cupMembers.role, ["manager", "captain"])))
        .returning({ id: cupMembers.userId });
      if (!removed.length) throw err("NOT_FOUND", "Member not found (the organizer can't be removed)");
      await emitPlay(tx, { kind: "cup.changed", userIds: [...(await memberIds(tx, id)), userId] });
    });
    return detail(id, me);
  });

  // ── scores ──────────────────────────────────────────────────────────────────
  app.put("/cups/:id/matches/:matchId/score", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id, matchId } = params(req, MatchParams);
    const b = body(req, CupScoreBody);
    const outcome = await retryTx(db, async (tx) => {
      const row = await liveCup(tx, id, true);
      if (b.version !== undefined && b.version !== row.version) throw err("CONFLICT", "The cup changed meanwhile — reload and try again");
      const match = findMatch(row.doc as Cup, matchId);
      const perms = await cupPermissions(tx, id, me);
      const audience = await memberIds(tx, id);
      if (perms.canScore) {
        await applyScore(tx, row, matchId, b);
        await emitPlay(tx, { kind: "cup.score", userIds: audience });
        return "final" as const;
      }
      const captain = perms.captainOf;
      if (!captain || (match.homeId !== captain && match.awayId !== captain)) throw err("FORBIDDEN", "Only the organizer, a manager or a captain of these teams can enter this score");
      // same score already reported by the opposing captain → both agree → final
      const [other] = await tx
        .select()
        .from(cupScoreReports)
        .where(and(eq(cupScoreReports.cupId, id), eq(cupScoreReports.matchId, matchId), eq(cupScoreReports.status, "pending")));
      const same = other && other.reporterTeamId && other.reporterTeamId !== captain && other.homeGoals === b.homeGoals && other.awayGoals === b.awayGoals && (other.homePens ?? null) === (b.homePens ?? null) && (other.awayPens ?? null) === (b.awayPens ?? null);
      if (same) {
        await applyScore(tx, row, matchId, b);
        await tx.update(cupScoreReports).set({ status: "confirmed", decidedBy: me.id, decidedAt: new Date() }).where(eq(cupScoreReports.id, other.id));
        await emitPlay(tx, { kind: "cup.score", userIds: audience });
        return "final" as const;
      }
      await tx
        .update(cupScoreReports)
        .set({ status: "superseded", decidedAt: new Date() })
        .where(and(eq(cupScoreReports.cupId, id), eq(cupScoreReports.matchId, matchId), eq(cupScoreReports.status, "pending")));
      await tx.insert(cupScoreReports).values({ cupId: id, matchId, reportedBy: me.id, reporterTeamId: captain, homeGoals: b.homeGoals, awayGoals: b.awayGoals, homePens: b.homePens ?? null, awayPens: b.awayPens ?? null });
      await emitPlay(tx, {
        kind: "cup.report",
        userIds: audience,
        notify: { userIds: audience.filter((u) => u !== me.id), kind: "cup.report", titleKey: "play:notify.cupReport.title", bodyKey: "play:notify.cupReport.body", vars: { cup: row.name }, url: `/play/cups?cup=${id}` },
      });
      return "pending" as const;
    });
    return { status: outcome, ...(await detail(id, me)) };
  });

  app.delete("/cups/:id/matches/:matchId/score", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id, matchId } = params(req, MatchParams);
    const b = body(req, ClearScoreBody);
    await retryTx(db, async (tx) => {
      const row = await liveCup(tx, id, true);
      if (b.version !== undefined && b.version !== row.version) throw err("CONFLICT", "The cup changed meanwhile — reload and try again");
      if (!(await cupPermissions(tx, id, me)).canScore) throw err("FORBIDDEN", "Only the organizer or a manager can clear a score");
      findMatch(row.doc as Cup, matchId);
      await applyScore(tx, row, matchId, { homeGoals: null, awayGoals: null });
      await emitPlay(tx, { kind: "cup.score", userIds: await memberIds(tx, id) });
    });
    return detail(id, me);
  });

  app.post("/cups/:id/reports/:reportId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id, reportId } = params(req, ReportParams);
    const { action } = body(req, CupReportDecisionBody);
    await retryTx(db, async (tx) => {
      const row = await liveCup(tx, id, true);
      const [r] = await tx.select().from(cupScoreReports).where(and(eq(cupScoreReports.id, reportId), eq(cupScoreReports.cupId, id)));
      if (!r || r.status !== "pending") throw err("INVALID_STATE", "This report is no longer pending");
      const match = findMatch(row.doc as Cup, r.matchId);
      const perms = await cupPermissions(tx, id, me);
      const opposingCaptain = !!perms.captainOf && perms.captainOf !== r.reporterTeamId && (match.homeId === perms.captainOf || match.awayId === perms.captainOf);
      if (!perms.canScore && !opposingCaptain) throw err("FORBIDDEN", "Only the other team's captain or an organizer can decide this report");
      if (action === "confirm") await applyScore(tx, row, r.matchId, r);
      await tx.update(cupScoreReports).set({ status: action === "confirm" ? "confirmed" : "rejected", decidedBy: me.id, decidedAt: new Date() }).where(eq(cupScoreReports.id, reportId));
      await emitPlay(tx, { kind: "cup.score", userIds: await memberIds(tx, id) });
    });
    return detail(id, me);
  });
}
