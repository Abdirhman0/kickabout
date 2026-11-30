// Cost splitter: organizer sets a total (or per-player price) and ticks who paid in cash. No payment processing.
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { GameIdParam, GameUserParam, MarkPaidBody, PutCostsBody, err, splitMinor, type GameCostsDTO } from "@pw/contracts";
import { extrasGameCostPayments, extrasGameCosts, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, params, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { displayNames, extrasContext, requireGameOrganizer, requireGameParticipant, type ExtrasContext } from "./context.ts";

export async function costsDTO(db: DbOrTx, c: ExtrasContext, gameId: string, viewerId: string): Promise<GameCostsDTO> {
  const [cfg] = await db.select().from(extrasGameCosts).where(eq(extrasGameCosts.gameId, gameId));
  const playerIds = await c.access.game.playerIds(gameId);
  const pays = await db.select().from(extrasGameCostPayments).where(eq(extrasGameCostPayments.gameId, gameId));
  const payBy = new Map(pays.map((p) => [p.userId, p]));
  const names = await displayNames(db, playerIds);
  const n = playerIds.length;
  const shares: (number | null)[] = !cfg ? playerIds.map(() => null) : cfg.mode === "total" ? splitMinor(cfg.amountMinor, n) : playerIds.map(() => cfg.amountMinor);
  const totalMinor = !cfg ? null : cfg.mode === "total" ? cfg.amountMinor : cfg.amountMinor * n;
  const players = playerIds.map((userId, i) => {
    const p = payBy.get(userId);
    return { userId, displayName: names.get(userId) ?? "", shareMinor: shares[i] ?? null, paid: p?.paid ?? false, paidAt: p?.paidAt?.toISOString() ?? null };
  });
  const collectedMinor = players.reduce((s, p) => s + (p.paid ? p.shareMinor ?? 0 : 0), 0);
  return {
    gameId,
    configured: !!cfg,
    mode: cfg?.mode ?? null,
    amountMinor: cfg?.amountMinor ?? null,
    currency: cfg?.currency ?? null,
    note: cfg?.note ?? "",
    totalMinor,
    players,
    collectedMinor,
    outstandingMinor: totalMinor === null ? 0 : Math.max(0, totalMinor - collectedMinor),
    canEdit: await c.access.game.isOrganizer(viewerId, gameId),
    updatedAt: cfg?.updatedAt.toISOString() ?? null,
  };
}

async function setPaid(tx: DbOrTx, gameId: string, userId: string, paid: boolean, by: string): Promise<void> {
  const now = new Date();
  await tx
    .insert(extrasGameCostPayments)
    .values({ gameId, userId, paid, markedBy: by, paidAt: paid ? now : null })
    .onConflictDoUpdate({
      target: [extrasGameCostPayments.gameId, extrasGameCostPayments.userId],
      // keep the original paidAt when re-marking an already-paid player
      set: { paid, markedBy: by, paidAt: paid ? sql`coalesce(${extrasGameCostPayments.paidAt}, ${now.toISOString()}::timestamptz)` : null },
    });
}

export default async function costRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get("/extras/games/:gameId/costs", async (req): Promise<GameCostsDTO> => {
    const me = requireUser(req);
    const { gameId } = params(req, GameIdParam);
    const c = extrasContext(deps);
    await requireGameParticipant(c, me.id, gameId);
    return costsDTO(deps.db, c, gameId, me.id);
  });

  app.put("/extras/games/:gameId/costs", { config: writeLimit }, async (req): Promise<GameCostsDTO> => {
    const me = requireUser(req);
    const { gameId } = params(req, GameIdParam);
    const b = body(req, PutCostsBody);
    const c = extrasContext(deps);
    await requireGameOrganizer(c, me.id, gameId);
    const players = new Set(await c.access.game.playerIds(gameId));
    const stranger = b.players?.find((p) => !players.has(p.userId));
    if (stranger) throw err("VALIDATION", "Not a confirmed player of this game", { userId: stranger.userId });
    const userIds = await c.access.game.participantIds(gameId);
    await retryTx(deps.db, async (tx) => {
      const values = { gameId, mode: b.mode, amountMinor: b.amountMinor, currency: b.currency, note: b.note ?? "", updatedBy: me.id, updatedAt: new Date() };
      await tx.insert(extrasGameCosts).values(values).onConflictDoUpdate({ target: extrasGameCosts.gameId, set: values });
      for (const p of b.players ?? []) await setPaid(tx, gameId, p.userId, p.paid, me.id);
      await emitPlay(tx, { kind: "extras.costs.changed", userIds });
    });
    return costsDTO(deps.db, c, gameId, me.id);
  });

  /** Organizer ticks one player as paid / unpaid (players cannot mark themselves — DECISIONS E-7). */
  app.put("/extras/games/:gameId/costs/players/:userId", { config: writeLimit }, async (req): Promise<GameCostsDTO> => {
    const me = requireUser(req);
    const { gameId, userId } = params(req, GameUserParam);
    const { paid } = body(req, MarkPaidBody);
    const c = extrasContext(deps);
    await requireGameOrganizer(c, me.id, gameId);
    if (!(await c.access.game.playerIds(gameId)).includes(userId)) throw err("NOT_FOUND", "Not a confirmed player of this game");
    const userIds = await c.access.game.participantIds(gameId);
    await retryTx(deps.db, async (tx) => {
      await setPaid(tx, gameId, userId, paid, me.id);
      await emitPlay(tx, { kind: "extras.costs.changed", userIds });
    });
    return costsDTO(deps.db, c, gameId, me.id);
  });

  app.delete("/extras/games/:gameId/costs", { config: writeLimit }, async (req): Promise<GameCostsDTO> => {
    const me = requireUser(req);
    const { gameId } = params(req, GameIdParam);
    const c = extrasContext(deps);
    await requireGameOrganizer(c, me.id, gameId);
    const userIds = await c.access.game.participantIds(gameId);
    await retryTx(deps.db, async (tx) => {
      await tx.delete(extrasGameCosts).where(eq(extrasGameCosts.gameId, gameId));
      await tx.delete(extrasGameCostPayments).where(eq(extrasGameCostPayments.gameId, gameId));
      await emitPlay(tx, { kind: "extras.costs.changed", userIds });
    });
    return costsDTO(deps.db, c, gameId, me.id);
  });
}
