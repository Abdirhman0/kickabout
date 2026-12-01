// User-added places: anyone signed in can add a spot anywhere; only its creator or an admin can change or remove it.
import type { FastifyInstance } from "fastify";
import { and, asc, eq, sql } from "drizzle-orm";
import { CreatePlaceBody, PatchPlaceBody, PlacesQuery, err, roundDistanceKm, round4, type PlaceDTO } from "@pw/contracts";
import { places, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser, type SessionUser } from "../../lib/session.ts";
import { hideDemo, notDemo } from "../../lib/settings.ts";
import { pointSql } from "../play/common.ts";
import { userRefs } from "../groups/service.ts";

type PlaceRow = typeof places.$inferSelect;

export async function placeDTOs(db: DbOrTx, rows: (PlaceRow & { dist?: number | null })[], viewer: SessionUser): Promise<PlaceDTO[]> {
  const refs = await userRefs(db, rows.map((r) => r.createdBy));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    location: { lat: r.geom.lat, lng: r.geom.lng },
    address: r.address,
    createdBy: r.createdBy ? refs.get(r.createdBy) ?? null : null,
    createdAt: r.createdAt.toISOString(),
    distanceKm: r.dist === null || r.dist === undefined ? null : roundDistanceKm(Number(r.dist)),
    canEdit: viewer.role === "admin" || (!!r.createdBy && r.createdBy === viewer.id),
    hidden: r.hidden,
  }));
}

async function loadPlace(db: DbOrTx, id: string): Promise<PlaceRow> {
  const [p] = await db.select().from(places).where(eq(places.id, id));
  if (!p) throw err("NOT_FOUND", "Place not found");
  return p;
}

/** Creator or admin; everyone else gets 403. */
function requirePlaceEditor(p: PlaceRow, me: SessionUser): void {
  if (me.role === "admin") return;
  if (!p.createdBy || p.createdBy !== me.id) throw err("FORBIDDEN", "Only the person who added this place (or an admin) can change it");
}

const loc = (l: { lat: number; lng: number }) => ({ lat: round4(l.lat), lng: round4(l.lng) });

export default async function placeRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  app.get("/places", async (req): Promise<PlaceDTO[]> => {
    const me = requireUser(req);
    const q = query(req, PlacesQuery);
    const origin = pointSql(q);
    const hide = await hideDemo(db);
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
    const rows = await db
      .select({ p: places, dist: sql<number>`ST_Distance(${places.geom}, ${origin}) / 1000` })
      .from(places)
      .where(
        and(
          eq(places.hidden, false),
          notDemo(hide, places.isDemo),
          sql`ST_DWithin(${places.geom}, ${origin}, ${q.radiusKm * 1000})`,
          like ? sql`${places.name} ilike ${like}` : undefined,
        ),
      )
      .orderBy(sql`ST_Distance(${places.geom}, ${origin})`, asc(places.name))
      .limit(q.limit);
    return placeDTOs(db, rows.map((r) => ({ ...r.p, dist: Number(r.dist) })), me);
  });

  app.get("/places/:id", async (req): Promise<PlaceDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const p = await loadPlace(db, id);
    if (p.hidden && me.role !== "admin" && p.createdBy !== me.id) throw err("NOT_FOUND", "Place not found");
    return (await placeDTOs(db, [p], me))[0]!;
  });

  app.post("/places", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, CreatePlaceBody);
    const [p] = await db
      .insert(places)
      .values({ kind: b.kind, name: b.name, geom: loc(b.location), address: b.address?.trim() || null, createdBy: me.id })
      .returning();
    return reply.code(201).send((await placeDTOs(db, [p!], me))[0]);
  });

  app.patch("/places/:id", { config: writeLimit }, async (req): Promise<PlaceDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchPlaceBody);
    const p = await loadPlace(db, id);
    requirePlaceEditor(p, me);
    const patch: Partial<typeof places.$inferInsert> = {};
    if (b.kind !== undefined) patch.kind = b.kind;
    if (b.name !== undefined) patch.name = b.name;
    if (b.location !== undefined) patch.geom = loc(b.location);
    if (b.address !== undefined) patch.address = b.address?.trim() || null;
    const [u] = Object.keys(patch).length ? await db.update(places).set(patch).where(eq(places.id, id)).returning() : [p];
    return (await placeDTOs(db, [u!], me))[0]!;
  });

  app.delete("/places/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const p = await loadPlace(db, id);
    requirePlaceEditor(p, me);
    await db.delete(places).where(eq(places.id, id)); // games keep their copied pin + name (place_id → null)
    return { deleted: true, id };
  });
}
