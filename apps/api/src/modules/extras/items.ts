// Who brings what: organizers add/remove items, players claim/unclaim (one claimant per item).
import type { FastifyInstance } from "fastify";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { AddItemBody, GameIdParam, GameItemParam, MAX_ITEMS_PER_GAME, err, type GameItemsDTO } from "@pw/contracts";
import { extrasGameItems, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, params, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { displayNames, extrasContext, requireGameOrganizer, requireGameParticipant, type ExtrasContext } from "./context.ts";

export async function itemsDTO(db: DbOrTx, c: ExtrasContext, gameId: string, viewerId: string): Promise<GameItemsDTO> {
  const rows = await db.select().from(extrasGameItems).where(eq(extrasGameItems.gameId, gameId)).orderBy(asc(extrasGameItems.createdAt), asc(extrasGameItems.id));
  const names = await displayNames(db, rows.map((r) => r.claimedBy).filter((x): x is string => !!x));
  return {
    gameId,
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      label: r.label,
      quantity: r.quantity,
      claimedBy: r.claimedBy ? { userId: r.claimedBy, displayName: names.get(r.claimedBy) ?? "" } : null,
      claimedAt: r.claimedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    })),
    canEdit: await c.access.game.isOrganizer(viewerId, gameId),
  };
}

export default async function itemRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const emit = async (tx: DbOrTx, c: ExtrasContext, gameId: string) =>
    emitPlay(tx, { kind: "extras.items.changed", userIds: await c.access.game.participantIds(gameId) });

  app.get("/extras/games/:gameId/items", async (req): Promise<GameItemsDTO> => {
    const me = requireUser(req);
    const { gameId } = params(req, GameIdParam);
    const c = extrasContext(deps);
    await requireGameParticipant(c, me.id, gameId);
    return itemsDTO(deps.db, c, gameId, me.id);
  });

  app.post("/extras/games/:gameId/items", { config: writeLimit }, async (req, reply): Promise<GameItemsDTO> => {
    const me = requireUser(req);
    const { gameId } = params(req, GameIdParam);
    const b = body(req, AddItemBody);
    const c = extrasContext(deps);
    await requireGameOrganizer(c, me.id, gameId);
    await retryTx(deps.db, async (tx) => {
      const [n] = await tx.select({ n: count() }).from(extrasGameItems).where(eq(extrasGameItems.gameId, gameId));
      if ((n?.n ?? 0) >= MAX_ITEMS_PER_GAME) throw err("INVALID_STATE", `At most ${MAX_ITEMS_PER_GAME} items per game`);
      await tx.insert(extrasGameItems).values({ gameId, kind: b.kind, label: b.kind === "custom" ? b.label! : (b.label ?? null), quantity: b.quantity, createdBy: me.id });
      await emit(tx, c, gameId);
    });
    reply.code(201);
    return itemsDTO(deps.db, c, gameId, me.id);
  });

  app.delete("/extras/games/:gameId/items/:itemId", { config: writeLimit }, async (req): Promise<GameItemsDTO> => {
    const me = requireUser(req);
    const { gameId, itemId } = params(req, GameItemParam);
    const c = extrasContext(deps);
    await requireGameOrganizer(c, me.id, gameId);
    await retryTx(deps.db, async (tx) => {
      const gone = await tx.delete(extrasGameItems).where(and(eq(extrasGameItems.id, itemId), eq(extrasGameItems.gameId, gameId))).returning({ id: extrasGameItems.id });
      if (!gone.length) throw err("NOT_FOUND", "Item not found");
      await emit(tx, c, gameId);
    });
    return itemsDTO(deps.db, c, gameId, me.id);
  });

  /** Claim is a compare-and-set on claimed_by IS NULL, so two players racing for the ball get one winner + 409. */
  app.post("/extras/games/:gameId/items/:itemId/claim", { config: writeLimit }, async (req): Promise<GameItemsDTO> => {
    const me = requireUser(req);
    const { gameId, itemId } = params(req, GameItemParam);
    const c = extrasContext(deps);
    await requireGameParticipant(c, me.id, gameId);
    await retryTx(deps.db, async (tx) => {
      const won = await tx
        .update(extrasGameItems)
        .set({ claimedBy: me.id, claimedAt: new Date() })
        .where(and(eq(extrasGameItems.id, itemId), eq(extrasGameItems.gameId, gameId), isNull(extrasGameItems.claimedBy)))
        .returning({ id: extrasGameItems.id });
      if (!won.length) {
        const [row] = await tx.select({ by: extrasGameItems.claimedBy }).from(extrasGameItems).where(and(eq(extrasGameItems.id, itemId), eq(extrasGameItems.gameId, gameId)));
        if (!row) throw err("NOT_FOUND", "Item not found");
        if (row.by === me.id) return; // idempotent
        throw err("CONFLICT", "Someone already brings this");
      }
      await emit(tx, c, gameId);
    });
    return itemsDTO(deps.db, c, gameId, me.id);
  });

  /** The claimant (or an organizer) releases an item. */
  app.post("/extras/games/:gameId/items/:itemId/unclaim", { config: writeLimit }, async (req): Promise<GameItemsDTO> => {
    const me = requireUser(req);
    const { gameId, itemId } = params(req, GameItemParam);
    const c = extrasContext(deps);
    await requireGameParticipant(c, me.id, gameId);
    const organizer = await c.access.game.isOrganizer(me.id, gameId);
    await retryTx(deps.db, async (tx) => {
      const [row] = await tx.select({ by: extrasGameItems.claimedBy }).from(extrasGameItems).where(and(eq(extrasGameItems.id, itemId), eq(extrasGameItems.gameId, gameId))).for("update");
      if (!row) throw err("NOT_FOUND", "Item not found");
      if (!row.by) return;
      if (row.by !== me.id && !organizer) throw err("FORBIDDEN", "Only the person bringing it or an organizer can release it");
      await tx.update(extrasGameItems).set({ claimedBy: null, claimedAt: null }).where(eq(extrasGameItems.id, itemId));
      await emit(tx, c, gameId);
    });
    return itemsDTO(deps.db, c, gameId, me.id);
  });
}
