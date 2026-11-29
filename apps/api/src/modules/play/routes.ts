import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, gte, or } from "drizzle-orm";
import type { MyPlayDTO } from "@pw/contracts";
import { amChallenges, amMatches, pitchReservations } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { requireUser } from "../../lib/session.ts";
import { myMembership, reservationDTOs } from "./common.ts";
import matchRoutes, { challengeDTOs, matchDTOs } from "./matches.ts";
import pitchRoutes from "./pitches.ts";
import teamRoutes, { teamDetail } from "./teams.ts";

/** play routes — owned by the play workstream (see docs/PLAN.md §8.4). */
export default async function playRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  await teamRoutes(app, deps);
  await matchRoutes(app, deps);
  await pitchRoutes(app, deps);

  /** Dashboard aggregate: my team, upcoming matches, challenges, reservations (one round trip for /play). */
  app.get("/am/me", async (req): Promise<MyPlayDTO> => {
    const me = requireUser(req);
    const { db } = deps;
    const mine = await myMembership(db, me.id);
    const since = new Date(Date.now() - 3 * 3600e3);
    const reservations = await db
      .select()
      .from(pitchReservations)
      .where(and(eq(pitchReservations.requesterUserId, me.id), gte(pitchReservations.endAt, since)))
      .orderBy(asc(pitchReservations.startAt))
      .limit(20);
    if (!mine) return { team: null, matches: [], incoming: [], outgoing: [], reservations: await reservationDTOs(db, reservations) };
    const matches = await db
      .select()
      .from(amMatches)
      .where(and(or(eq(amMatches.homeTeamId, mine.teamId), eq(amMatches.awayTeamId, mine.teamId)), gte(amMatches.slotEnd, since)))
      .orderBy(asc(amMatches.slotStart))
      .limit(20);
    const challenges = await db
      .select()
      .from(amChallenges)
      .where(and(or(eq(amChallenges.fromTeamId, mine.teamId), eq(amChallenges.toTeamId, mine.teamId)), eq(amChallenges.status, "pending")))
      .orderBy(desc(amChallenges.createdAt))
      .limit(30);
    const cd = await challengeDTOs(db, challenges);
    return {
      team: await teamDetail(db, mine.teamId, me.id),
      matches: await matchDTOs(db, matches, me.id),
      incoming: cd.filter((c) => c.to.id === mine.teamId),
      outgoing: cd.filter((c) => c.from.id === mine.teamId),
      reservations: await reservationDTOs(db, reservations),
    };
  });
}
