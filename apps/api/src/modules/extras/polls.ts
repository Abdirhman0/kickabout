// Best-day poll for a game or a group: organizers create/close, members vote (multi-select).
import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { ClosePollBody, CreatePollBody, PollListQuery, VoteBody, err, type PollDTO, type PollScope } from "@pw/contracts";
import { extrasPollOptions, extrasPollVotes, extrasPolls, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { displayNames, extrasContext, type ExtrasContext } from "./context.ts";

type PollRow = typeof extrasPolls.$inferSelect;

const isMember = (c: ExtrasContext, scope: PollScope, userId: string, id: string) =>
  scope === "game" ? c.access.game.isParticipant(userId, id) : c.access.group.isMember(userId, id);
const isManager = (c: ExtrasContext, scope: PollScope, userId: string, id: string) =>
  scope === "game" ? c.access.game.isOrganizer(userId, id) : c.access.group.isOrganizer(userId, id);
const audience = (c: ExtrasContext, scope: PollScope, id: string) =>
  scope === "game" ? c.access.game.participantIds(id) : c.access.group.memberIds(id);
/** Web route the poll lives on (Play v2 routes). */
const scopeUrl = (scope: PollScope, id: string) => (scope === "game" ? `/play/games/${id}` : `/play/groups/${id}`);

async function requireMember(c: ExtrasContext, scope: PollScope, userId: string, id: string) {
  if (!(await isMember(c, scope, userId, id))) throw err("FORBIDDEN", `Only members of this ${scope} can see its polls`);
}
async function requireManager(c: ExtrasContext, scope: PollScope, userId: string, id: string) {
  if (!(await isManager(c, scope, userId, id))) throw err("FORBIDDEN", `Only this ${scope}'s organizers can do this`);
}

export async function pollDTOs(db: DbOrTx, c: ExtrasContext, polls: PollRow[], viewerId: string): Promise<PollDTO[]> {
  if (!polls.length) return [];
  const ids = polls.map((p) => p.id);
  const options = await db.select().from(extrasPollOptions).where(inArray(extrasPollOptions.pollId, ids)).orderBy(asc(extrasPollOptions.position));
  const votes = await db.select().from(extrasPollVotes).where(inArray(extrasPollVotes.pollId, ids)).orderBy(asc(extrasPollVotes.createdAt));
  const names = await displayNames(db, votes.map((v) => v.userId));
  const out: PollDTO[] = [];
  for (const p of polls) {
    const opts = options
      .filter((o) => o.pollId === p.id)
      .map((o) => {
        const vs = votes.filter((v) => v.optionId === o.id);
        return {
          id: o.id,
          startsAt: o.startsAt.toISOString(),
          durationMin: o.durationMin,
          votes: vs.length,
          voters: vs.map((v) => ({ userId: v.userId, displayName: names.get(v.userId) ?? "" })),
          mine: vs.some((v) => v.userId === viewerId),
        };
      });
    // most votes; ties → earliest date (options are stored in date order)
    const leader = opts.reduce<(typeof opts)[number] | null>((best, o) => (o.votes > 0 && (!best || o.votes > best.votes) ? o : best), null);
    out.push({
      id: p.id,
      scope: p.scope,
      scopeId: p.scopeId,
      title: p.title,
      status: p.status,
      createdBy: p.createdBy,
      createdAt: p.createdAt.toISOString(),
      closedAt: p.closedAt?.toISOString() ?? null,
      options: opts,
      winningOptionId: p.status === "closed" && p.winningOptionId ? p.winningOptionId : (leader?.id ?? null),
      voterCount: new Set(votes.filter((v) => v.pollId === p.id).map((v) => v.userId)).size,
      canManage: await isManager(c, p.scope, viewerId, p.scopeId),
    });
  }
  return out;
}

async function loadPoll(db: DbOrTx, id: string): Promise<PollRow> {
  const [p] = await db.select().from(extrasPolls).where(eq(extrasPolls.id, id));
  if (!p) throw err("NOT_FOUND", "Poll not found");
  return p;
}

export default async function pollRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const one = async (c: ExtrasContext, id: string, viewerId: string) => (await pollDTOs(deps.db, c, [await loadPoll(deps.db, id)], viewerId))[0]!;

  app.post("/extras/polls", { config: writeLimit }, async (req, reply): Promise<PollDTO> => {
    const me = requireUser(req);
    const b = body(req, CreatePollBody);
    const c = extrasContext(deps);
    await requireManager(c, b.scope, me.id, b.scopeId);
    if (b.options.some((o) => Date.parse(o.startsAt) <= Date.now())) throw err("VALIDATION", "Poll options must be in the future");
    const userIds = await audience(c, b.scope, b.scopeId);
    const sorted = [...b.options].sort((x, y) => Date.parse(x.startsAt) - Date.parse(y.startsAt));
    const pollId = await retryTx(deps.db, async (tx) => {
      const [p] = await tx.insert(extrasPolls).values({ scope: b.scope, scopeId: b.scopeId, title: b.title ?? "", createdBy: me.id }).returning();
      await tx.insert(extrasPollOptions).values(sorted.map((o, i) => ({ pollId: p!.id, startsAt: new Date(o.startsAt), durationMin: o.durationMin ?? null, position: i })));
      const others = userIds.filter((u) => u !== me.id);
      await emitPlay(tx, {
        kind: "extras.poll.changed",
        userIds: [...userIds, me.id],
        notify: others.length
          ? { userIds: others, kind: "extras.poll.created", titleKey: "extras:notify.pollCreated.title", bodyKey: "extras:notify.pollCreated.body", vars: { title: b.title ?? "", options: sorted.length }, url: scopeUrl(b.scope, b.scopeId) }
          : null,
      });
      return p!.id;
    });
    reply.code(201);
    return one(c, pollId, me.id);
  });

  app.get("/extras/polls", async (req): Promise<PollDTO[]> => {
    const me = requireUser(req);
    const q = query(req, PollListQuery);
    const c = extrasContext(deps);
    await requireMember(c, q.scope, me.id, q.scopeId);
    const rows = await deps.db
      .select()
      .from(extrasPolls)
      .where(and(eq(extrasPolls.scope, q.scope), eq(extrasPolls.scopeId, q.scopeId)))
      .orderBy(desc(extrasPolls.createdAt))
      .limit(20);
    return pollDTOs(deps.db, c, rows, me.id);
  });

  app.get("/extras/polls/:id", async (req): Promise<PollDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const c = extrasContext(deps);
    const p = await loadPoll(deps.db, id);
    await requireMember(c, p.scope, me.id, p.scopeId);
    return one(c, id, me.id);
  });

  /** Replaces the caller's votes with `optionIds` (empty = withdraw). */
  app.put("/extras/polls/:id/vote", { config: writeLimit }, async (req): Promise<PollDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { optionIds } = body(req, VoteBody);
    const c = extrasContext(deps);
    const p = await loadPoll(deps.db, id);
    await requireMember(c, p.scope, me.id, p.scopeId);
    const userIds = await audience(c, p.scope, p.scopeId);
    await retryTx(deps.db, async (tx) => {
      const [locked] = await tx.select({ status: extrasPolls.status }).from(extrasPolls).where(eq(extrasPolls.id, id)).for("update");
      if (locked?.status !== "open") throw err("INVALID_STATE", "This poll is closed");
      const wanted = [...new Set(optionIds)];
      if (wanted.length) {
        const valid = await tx.select({ id: extrasPollOptions.id }).from(extrasPollOptions).where(and(eq(extrasPollOptions.pollId, id), inArray(extrasPollOptions.id, wanted)));
        if (valid.length !== wanted.length) throw err("VALIDATION", "Unknown option for this poll");
      }
      await tx.delete(extrasPollVotes).where(and(eq(extrasPollVotes.pollId, id), eq(extrasPollVotes.userId, me.id)));
      if (wanted.length) await tx.insert(extrasPollVotes).values(wanted.map((optionId) => ({ optionId, pollId: id, userId: me.id })));
      await emitPlay(tx, { kind: "extras.poll.changed", userIds: [...userIds, me.id] });
    });
    return one(c, id, me.id);
  });

  app.post("/extras/polls/:id/close", { config: writeLimit }, async (req): Promise<PollDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { winningOptionId } = body(req, ClosePollBody);
    const c = extrasContext(deps);
    const p = await loadPoll(deps.db, id);
    await requireManager(c, p.scope, me.id, p.scopeId);
    const userIds = await audience(c, p.scope, p.scopeId);
    await retryTx(deps.db, async (tx) => {
      const [locked] = await tx.select().from(extrasPolls).where(eq(extrasPolls.id, id)).for("update");
      if (locked?.status !== "open") throw err("INVALID_STATE", "This poll is already closed");
      let winner = winningOptionId ?? null;
      if (winner) {
        const [o] = await tx.select({ id: extrasPollOptions.id }).from(extrasPollOptions).where(and(eq(extrasPollOptions.pollId, id), eq(extrasPollOptions.id, winner)));
        if (!o) throw err("VALIDATION", "Unknown option for this poll");
      } else {
        winner = (await pollDTOs(tx, c, [locked], me.id))[0]!.winningOptionId;
      }
      await tx.update(extrasPolls).set({ status: "closed", closedAt: new Date(), winningOptionId: winner }).where(eq(extrasPolls.id, id));
      const others = userIds.filter((u) => u !== me.id);
      await emitPlay(tx, {
        kind: "extras.poll.changed",
        userIds: [...userIds, me.id],
        notify: others.length
          ? { userIds: others, kind: "extras.poll.closed", titleKey: "extras:notify.pollClosed.title", bodyKey: winner ? "extras:notify.pollClosed.body" : "extras:notify.pollClosed.bodyNoWinner", vars: { title: p.title }, url: scopeUrl(p.scope, p.scopeId) }
          : null,
      });
    });
    return one(c, id, me.id);
  });

  app.delete("/extras/polls/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const c = extrasContext(deps);
    const p = await loadPoll(deps.db, id);
    await requireManager(c, p.scope, me.id, p.scopeId);
    const userIds = await audience(c, p.scope, p.scopeId);
    await retryTx(deps.db, async (tx) => {
      await tx.delete(extrasPolls).where(eq(extrasPolls.id, id));
      await emitPlay(tx, { kind: "extras.poll.changed", userIds: [...userIds, me.id] });
    });
    return { ok: true };
  });
}
