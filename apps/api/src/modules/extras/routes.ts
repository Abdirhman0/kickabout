import { randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import {
  DEFAULT_EXTRAS_LAYOUT, EXTRAS_SURFACES, ExtrasLayout, FairTeamsBody, SURFACE_MODULES, fairTeams,
  type ExtrasLayoutDTO, type FairTeamsResult, type ModuleId,
} from "@pw/contracts";
import { extrasLayouts } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import conditionRoutes from "./conditions.ts";
import costRoutes from "./costs.ts";
import itemRoutes from "./items.ts";
import pollRoutes from "./polls.ts";

/** A stored layout read back after the module list changed: drop what is no longer allowed instead of failing. */
export function sanitizeLayout(raw: unknown): ExtrasLayout {
  const parsed = ExtrasLayout.safeParse(raw);
  if (parsed.success) return parsed.data;
  const s = ((raw as { surfaces?: Record<string, unknown> } | null)?.surfaces ?? {}) as Record<string, unknown>;
  const out = { surfaces: { ...DEFAULT_EXTRAS_LAYOUT.surfaces } };
  for (const surface of EXTRAS_SURFACES) {
    const list = Array.isArray(s[surface]) ? (s[surface] as unknown[]) : null;
    if (list) out.surfaces[surface] = [...new Set(list.filter((m): m is ModuleId => (SURFACE_MODULES[surface] as readonly unknown[]).includes(m)))];
  }
  return out;
}

/** Extras tray modules (PLAN_V2 §5) — owned by the v2 Phase E backend workstream. */
export default async function extrasRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  await conditionRoutes(app, deps);
  await costRoutes(app, deps);
  await pollRoutes(app, deps);
  await itemRoutes(app, deps);

  /** Stateless balanced split; same players + seed → same sides. Omit `seed` to get a fresh shuffle. */
  app.post("/extras/fair-teams", { config: writeLimit }, async (req): Promise<FairTeamsResult> => {
    requireUser(req);
    const b = body(req, FairTeamsBody);
    return fairTeams(b.players, b.seed ?? randomInt(2 ** 31 - 1));
  });

  app.get("/me/extras-layout", async (req): Promise<ExtrasLayoutDTO> => {
    const me = requireUser(req);
    const [row] = await deps.db.select().from(extrasLayouts).where(eq(extrasLayouts.userId, me.id));
    if (!row) return { ...DEFAULT_EXTRAS_LAYOUT, isDefault: true, updatedAt: null };
    return { ...sanitizeLayout(row.layout), isDefault: false, updatedAt: row.updatedAt.toISOString() };
  });

  app.put("/me/extras-layout", { config: writeLimit }, async (req): Promise<ExtrasLayoutDTO> => {
    const me = requireUser(req);
    const layout = body(req, ExtrasLayout);
    const updatedAt = new Date();
    await retryTx(deps.db, async (tx) => {
      await tx.insert(extrasLayouts).values({ userId: me.id, layout, updatedAt }).onConflictDoUpdate({ target: extrasLayouts.userId, set: { layout, updatedAt } });
      await emitPlay(tx, { kind: "extras.layout.changed", userIds: [me.id] });
    });
    return { ...layout, isDefault: false, updatedAt: updatedAt.toISOString() };
  });

  /** Back to defaults. */
  app.delete("/me/extras-layout", { config: writeLimit }, async (req): Promise<ExtrasLayoutDTO> => {
    const me = requireUser(req);
    await retryTx(deps.db, async (tx) => {
      await tx.delete(extrasLayouts).where(eq(extrasLayouts.userId, me.id));
      await emitPlay(tx, { kind: "extras.layout.changed", userIds: [me.id] });
    });
    return { ...DEFAULT_EXTRAS_LAYOUT, isDefault: true, updatedAt: null };
  });
}
