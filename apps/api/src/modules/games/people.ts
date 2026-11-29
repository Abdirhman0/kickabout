// v2 Phase B — "people near you" (opt-in available_as_guest only), people search for adding players, play profile.
import type { FastifyInstance } from "fastify";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import {
  PeopleNearbyQuery, PeopleSearchQuery, PlayProfileBody, roundDistanceKm, type PersonNearbyDTO, type PersonSearchDTO, type PlayProfileDTO,
  type PositionHint,
} from "@pw/contracts";
import { playerProfiles, users } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { pointSql } from "../play/common.ts";
import { avatarSeed } from "../groups/service.ts";

export default async function peopleRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  /**
   * Opted-in players around a point. A person is listed only within BOTH the query radius and their own
   * guest radius; output is display name + area label + distance rounded to 0.5 km (never coordinates).
   */
  app.get("/people/nearby", async (req): Promise<PersonNearbyDTO[]> => {
    const me = requireUser(req);
    const q = query(req, PeopleNearbyQuery);
    const origin = pointSql(q);
    const rows = await db
      .select({
        id: users.id, name: users.displayName, label: users.homeLabel,
        dist: sql<number>`ST_Distance(${users.homeGeom}, ${origin}) / 1000`,
        positions: sql<PositionHint[] | null>`(select p.preferred_positions::text[] from player_profiles p where p.user_id = "users"."id")`,
      })
      .from(users)
      .where(
        and(
          eq(users.availableAsGuest, true),
          ne(users.id, me.id),
          sql`${users.homeGeom} is not null`,
          sql`ST_DWithin(${users.homeGeom}, ${origin}, least(${q.radiusKm}::float8, ${users.guestRadiusKm}::float8) * 1000)`,
          q.position ? sql`exists(select 1 from player_profiles p where p.user_id = "users"."id" and ${q.position}::position_hint = any(p.preferred_positions))` : undefined,
        ),
      )
      .orderBy(sql`ST_Distance(${users.homeGeom}, ${origin})`, asc(users.displayName))
      .limit(q.limit);
    return rows.map((r) => ({
      userId: r.id, displayName: r.name, avatarSeed: avatarSeed(r.id), areaLabel: r.label, distanceKm: roundDistanceKm(Number(r.dist)),
      preferredPositions: (r.positions ?? []) as PositionHint[],
    }));
  });

  /**
   * Name search for "add player". Privacy: only people the searcher already plays with (shared group or game) or
   * who opted in as available to play are searchable.
   */
  app.get("/people/search", async (req): Promise<PersonSearchDTO[]> => {
    const me = requireUser(req);
    const q = query(req, PeopleSearchQuery);
    const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const rows = await db
      .select({ id: users.id, name: users.displayName, label: users.homeLabel })
      .from(users)
      .where(
        and(
          ne(users.id, me.id),
          sql`${users.displayName} ilike ${like}`,
          sql`(${users.availableAsGuest}
            or exists(select 1 from group_members a join group_members b on a.group_id = b.group_id where a.user_id = ${me.id} and b.user_id = "users"."id")
            or exists(select 1 from game_players a join game_players b on a.game_id = b.game_id where a.user_id = ${me.id} and b.user_id = "users"."id"))`,
        ),
      )
      .orderBy(asc(users.displayName))
      .limit(q.limit);
    return rows.map((r) => ({ userId: r.id, displayName: r.name, avatarSeed: avatarSeed(r.id), areaLabel: r.label }));
  });

  app.get("/people/me/profile", async (req): Promise<PlayProfileDTO> => {
    const me = requireUser(req);
    return profileOf(me.id);
  });

  app.put("/people/me/profile", { config: writeLimit }, async (req): Promise<PlayProfileDTO> => {
    const me = requireUser(req);
    const b = body(req, PlayProfileBody);
    await db.transaction(async (tx) => {
      const set = {
        updatedAt: new Date(),
        ...(b.preferredPositions !== undefined ? { preferredPositions: [...new Set(b.preferredPositions)] } : {}),
        ...(b.selfLevel !== undefined ? { selfLevel: b.selfLevel } : {}),
      };
      await tx.insert(playerProfiles).values({ userId: me.id, ...set }).onConflictDoUpdate({ target: playerProfiles.userId, set });
      await emitPlay(tx, { kind: "profile.updated", userIds: [me.id] });
    });
    return profileOf(me.id);
  });

  async function profileOf(userId: string): Promise<PlayProfileDTO> {
    const [p] = await db.select().from(playerProfiles).where(eq(playerProfiles.userId, userId));
    const [u] = await db.select({ g: users.availableAsGuest }).from(users).where(eq(users.id, userId));
    return { preferredPositions: p?.preferredPositions ?? [], selfLevel: p?.selfLevel ?? null, availableAsGuest: !!u?.g };
  }
}
