// Group → league. Organizers (organizer, co-organizers, coaches of the group, admins) create one league per group,
// make teams from members (by hand or split automatically), generate round-robin fixtures, enter results with
// scorers; everyone who can see the group gets the table (P W D L GF GA GD Pts) and top scorers.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import {
  AutoTeamsBody, CreateGroupLeagueBody, LeagueFixtureParams, LeagueResultBody, LeagueTeamBody, LeagueTeamMembersBody, LeagueTeamParams,
  PatchGroupLeagueBody, err, hashSeed, teamShortName, type GroupLeagueDTO, type UserRef,
} from "@pw/contracts";
import { computeTable, roundRobin } from "@pw/league";
import {
  groupLeagueFixtures, groupLeagueMembers, groupLeagues, groupLeagueScorers, groupLeagueTeams, groupMembers, users, type DbOrTx,
} from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { globalRole } from "../../lib/roles.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { avatarSeed, groupMemberIds, groupRoleOf, liveGroup, requireGroupOrganizer } from "./service.ts";

type League = typeof groupLeagues.$inferSelect;

async function leagueOf(db: DbOrTx, groupId: string, lock = false): Promise<League | null> {
  const q = db.select().from(groupLeagues).where(eq(groupLeagues.groupId, groupId));
  const [l] = lock ? await q.for("update") : await q;
  return l ?? null;
}
async function requireLeague(db: DbOrTx, groupId: string, lock = false): Promise<League> {
  const l = await leagueOf(db, groupId, lock);
  if (!l) throw err("NOT_FOUND", "This group has no league yet");
  return l;
}

/** Can the viewer see the group's league? Members always; anyone for public groups; admins. */
async function canView(db: DbOrTx, groupId: string, viewerId: string): Promise<boolean> {
  const g = await liveGroup(db, groupId);
  if (g.visibility === "public" || (await groupRoleOf(db, groupId, viewerId))) return true;
  return (await globalRole(db, viewerId)) === "admin";
}

async function canManage(db: DbOrTx, groupId: string, userId: string): Promise<boolean> {
  try {
    await requireGroupOrganizer(db, groupId, userId);
    return true;
  } catch {
    return false;
  }
}

export async function leagueView(db: DbOrTx, groupId: string, viewerId: string): Promise<GroupLeagueDTO> {
  const manager = await canManage(db, groupId, viewerId);
  const l = await leagueOf(db, groupId);
  const empty: GroupLeagueDTO = { groupId, canManage: manager, league: null, teams: [], unassigned: [], fixtures: [], table: [], topScorers: [] };
  if (!l) return empty;
  const teams = await db.select().from(groupLeagueTeams).where(eq(groupLeagueTeams.leagueId, l.id)).orderBy(asc(groupLeagueTeams.createdAt), asc(groupLeagueTeams.name));
  const members = await db
    .select({ teamId: groupLeagueMembers.teamId, userId: groupLeagueMembers.userId, displayName: users.displayName })
    .from(groupLeagueMembers)
    .innerJoin(users, eq(users.id, groupLeagueMembers.userId))
    .where(eq(groupLeagueMembers.leagueId, l.id))
    .orderBy(asc(users.displayName));
  const groupPeople = await db
    .select({ userId: groupMembers.userId, displayName: users.displayName })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(eq(groupMembers.groupId, groupId))
    .orderBy(asc(users.displayName));
  const ref = (u: { userId: string; displayName: string }): UserRef => ({ userId: u.userId, displayName: u.displayName, avatarSeed: avatarSeed(u.userId) });
  const onTeam = new Set(members.map((m) => m.userId));
  const fixtures = await db.select().from(groupLeagueFixtures).where(eq(groupLeagueFixtures.leagueId, l.id)).orderBy(asc(groupLeagueFixtures.round), asc(groupLeagueFixtures.id));
  const scorers = fixtures.length
    ? await db
        .select({ fixtureId: groupLeagueScorers.fixtureId, userId: groupLeagueScorers.userId, teamId: groupLeagueScorers.teamId, goals: groupLeagueScorers.goals, displayName: users.displayName })
        .from(groupLeagueScorers)
        .innerJoin(users, eq(users.id, groupLeagueScorers.userId))
        .where(inArray(groupLeagueScorers.fixtureId, fixtures.map((f) => f.id)))
    : [];
  const played = fixtures
    .filter((f) => f.homeGoals !== null && f.awayGoals !== null)
    .sort((a, b) => (a.playedAt?.getTime() ?? 0) - (b.playedAt?.getTime() ?? 0) || a.round - b.round);
  const table = computeTable(
    teams.map((t) => ({ id: t.id, name: t.name })),
    played.map((f) => ({ homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId, homeScore: f.homeGoals!, awayScore: f.awayGoals! })),
  );
  const goals = new Map<string, { userId: string; displayName: string; teamId: string; goals: number }>();
  for (const s of scorers) {
    const cur = goals.get(s.userId) ?? { userId: s.userId, displayName: s.displayName, teamId: s.teamId, goals: 0 };
    cur.goals += s.goals;
    goals.set(s.userId, cur);
  }
  return {
    groupId,
    canManage: manager,
    league: { id: l.id, name: l.name, status: l.status, doubleRound: l.doubleRound },
    teams: teams.map((t) => ({ id: t.id, name: t.name, shortName: teamShortName(t.name), seed: t.seed, members: members.filter((m) => m.teamId === t.id).map(ref) })),
    unassigned: groupPeople.filter((p) => !onTeam.has(p.userId)).map(ref),
    fixtures: fixtures.map((f) => ({
      id: f.id, round: f.round, homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId, homeGoals: f.homeGoals, awayGoals: f.awayGoals, playedAt: f.playedAt?.toISOString() ?? null,
      scorers: scorers.filter((s) => s.fixtureId === f.id).map((s) => ({ userId: s.userId, displayName: s.displayName, teamId: s.teamId, goals: s.goals })),
    })),
    table: table.map(({ team, ...r }) => ({ teamId: team.id, ...r })),
    topScorers: [...goals.values()]
      .sort((a, b) => b.goals - a.goals || a.displayName.localeCompare(b.displayName))
      .slice(0, 10)
      .map((s) => ({ ...s, avatarSeed: avatarSeed(s.userId) })),
  };
}

const hasResults = async (db: DbOrTx, leagueId: string) =>
  (await db.select({ id: groupLeagueFixtures.id }).from(groupLeagueFixtures).where(and(eq(groupLeagueFixtures.leagueId, leagueId), isNotNull(groupLeagueFixtures.homeGoals))).limit(1)).length > 0;

export default async function groupLeagueRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  /** Runs an organizer write in a transaction, tells the group's open screens, returns the fresh view. */
  async function write(req: FastifyRequest, groupId: string, fn: (tx: DbOrTx, meId: string) => Promise<void>): Promise<GroupLeagueDTO> {
    const me = requireUser(req);
    await retryTx(db, async (tx) => {
      await liveGroup(tx, groupId);
      await requireGroupOrganizer(tx, groupId, me.id);
      await fn(tx, me.id);
      await emitPlay(tx, { kind: "group.league", userIds: await groupMemberIds(tx, [groupId]), groupIds: [groupId] });
    });
    return leagueView(db, groupId, me.id);
  }

  app.get("/groups/:id/league", async (req): Promise<GroupLeagueDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    if (!(await canView(db, id, me.id))) throw err("NOT_FOUND", "Group not found");
    return leagueView(db, id, me.id);
  });

  app.post("/groups/:id/league", { config: writeLimit }, async (req, reply) => {
    const { id } = params(req, IdParam);
    const b = body(req, CreateGroupLeagueBody);
    const view = await write(req, id, async (tx, me) => {
      if (await leagueOf(tx, id, true)) throw err("CONFLICT", "This group already has a league");
      await tx.insert(groupLeagues).values({ groupId: id, name: b.name, doubleRound: b.doubleRound, createdBy: me });
    });
    return reply.code(201).send(view);
  });

  app.patch("/groups/:id/league", { config: writeLimit }, async (req) => {
    const { id } = params(req, IdParam);
    const b = body(req, PatchGroupLeagueBody);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id, true);
      const set: Partial<typeof groupLeagues.$inferInsert> = {};
      if (b.name !== undefined) set.name = b.name;
      if (b.doubleRound !== undefined) {
        if (l.status !== "setup") throw err("INVALID_STATE", "The format is fixed once fixtures exist");
        set.doubleRound = b.doubleRound;
      }
      if (b.status === "finished") set.status = "finished";
      if (Object.keys(set).length) await tx.update(groupLeagues).set(set).where(eq(groupLeagues.id, l.id));
    });
  });

  app.delete("/groups/:id/league", { config: writeLimit }, async (req) => {
    const { id } = params(req, IdParam);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id, true);
      await tx.delete(groupLeagues).where(eq(groupLeagues.id, l.id));
    });
  });

  // ── teams ────────────────────────────────────────────────────────────────
  const setupOnly = (l: League) => {
    if (l.status !== "setup") throw err("INVALID_STATE", "Teams are fixed once fixtures exist");
  };

  app.post("/groups/:id/league/teams", { config: writeLimit }, async (req, reply) => {
    const { id } = params(req, IdParam);
    const b = body(req, LeagueTeamBody);
    const view = await write(req, id, async (tx) => {
      const l = await requireLeague(tx, id, true);
      setupOnly(l);
      const n = (await tx.select({ id: groupLeagueTeams.id }).from(groupLeagueTeams).where(eq(groupLeagueTeams.leagueId, l.id))).length;
      if (n >= 16) throw err("VALIDATION", "A league has at most 16 teams");
      await tx.insert(groupLeagueTeams).values({ leagueId: l.id, name: b.name, seed: hashSeed(`${l.id}:${b.name}`) });
    });
    return reply.code(201).send(view);
  });

  app.patch("/groups/:id/league/teams/:teamId", { config: writeLimit }, async (req) => {
    const { id, teamId } = params(req, LeagueTeamParams);
    const b = body(req, LeagueTeamBody);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id);
      const done = await tx.update(groupLeagueTeams).set({ name: b.name }).where(and(eq(groupLeagueTeams.id, teamId), eq(groupLeagueTeams.leagueId, l.id))).returning({ id: groupLeagueTeams.id });
      if (!done.length) throw err("NOT_FOUND", "Team not found");
    });
  });

  app.delete("/groups/:id/league/teams/:teamId", { config: writeLimit }, async (req) => {
    const { id, teamId } = params(req, LeagueTeamParams);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id, true);
      setupOnly(l);
      const done = await tx.delete(groupLeagueTeams).where(and(eq(groupLeagueTeams.id, teamId), eq(groupLeagueTeams.leagueId, l.id))).returning({ id: groupLeagueTeams.id });
      if (!done.length) throw err("NOT_FOUND", "Team not found");
    });
  });

  /** Sets a team's squad (group members only); players move from their old team. Allowed while the league runs. */
  app.put("/groups/:id/league/teams/:teamId/members", { config: writeLimit }, async (req) => {
    const { id, teamId } = params(req, LeagueTeamParams);
    const b = body(req, LeagueTeamMembersBody);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id, true);
      const [team] = await tx.select().from(groupLeagueTeams).where(and(eq(groupLeagueTeams.id, teamId), eq(groupLeagueTeams.leagueId, l.id)));
      if (!team) throw err("NOT_FOUND", "Team not found");
      const ids = [...new Set(b.userIds)];
      const inGroup = new Set(await groupMemberIds(tx, [id]));
      if (ids.some((u) => !inGroup.has(u))) throw err("VALIDATION", "Only group members can play in the league");
      await tx.delete(groupLeagueMembers).where(eq(groupLeagueMembers.teamId, teamId));
      if (ids.length) {
        await tx.delete(groupLeagueMembers).where(and(eq(groupLeagueMembers.leagueId, l.id), inArray(groupLeagueMembers.userId, ids)));
        await tx.insert(groupLeagueMembers).values(ids.map((userId) => ({ leagueId: l.id, teamId, userId })));
      }
    });
  });

  /** Splits all group members into N teams (creates "Team 1…N" when missing; replaces squads). Setup only. */
  app.post("/groups/:id/league/teams/auto", { config: writeLimit }, async (req) => {
    const { id } = params(req, IdParam);
    const b = body(req, AutoTeamsBody);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id, true);
      setupOnly(l);
      const people = await groupMemberIds(tx, [id]);
      if (people.length < b.teams) throw err("VALIDATION", "Not enough members for that many teams");
      let teams = await tx.select().from(groupLeagueTeams).where(eq(groupLeagueTeams.leagueId, l.id)).orderBy(asc(groupLeagueTeams.createdAt), asc(groupLeagueTeams.name));
      const taken = new Set(teams.map((t) => t.name));
      for (let i = 1; teams.length < b.teams; i++) {
        const name = `Team ${i}`;
        if (taken.has(name)) continue;
        const [t] = await tx.insert(groupLeagueTeams).values({ leagueId: l.id, name, seed: hashSeed(`${l.id}:${name}`) }).returning();
        teams = [...teams, t!];
      }
      teams = teams.slice(0, b.teams);
      // stable shuffle (seeded by the league), then deal like cards
      const order = [...people].sort((x, y) => hashSeed(`${l.id}:${x}`) - hashSeed(`${l.id}:${y}`) || x.localeCompare(y));
      await tx.delete(groupLeagueMembers).where(eq(groupLeagueMembers.leagueId, l.id));
      await tx.insert(groupLeagueMembers).values(order.map((userId, i) => ({ leagueId: l.id, teamId: teams[i % teams.length]!.id, userId })));
    });
  });

  // ── fixtures & results ───────────────────────────────────────────────────
  /** Round-robin fixtures for the current teams; the league becomes active. Regenerating is only allowed before any result. */
  app.post("/groups/:id/league/fixtures", { config: writeLimit }, async (req) => {
    const { id } = params(req, IdParam);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id, true);
      if (l.status === "finished") throw err("INVALID_STATE", "This league is finished");
      if (await hasResults(tx, l.id)) throw err("INVALID_STATE", "Fixtures can't be regenerated after results were entered");
      const teams = await tx.select({ id: groupLeagueTeams.id }).from(groupLeagueTeams).where(eq(groupLeagueTeams.leagueId, l.id)).orderBy(asc(groupLeagueTeams.createdAt), asc(groupLeagueTeams.name));
      if (teams.length < 2) throw err("VALIDATION", "A league needs at least two teams");
      await tx.delete(groupLeagueFixtures).where(eq(groupLeagueFixtures.leagueId, l.id));
      await tx.insert(groupLeagueFixtures).values(roundRobin(teams.map((t) => t.id), l.doubleRound).map((p) => ({ leagueId: l.id, ...p })));
      await tx.update(groupLeagues).set({ status: "active" }).where(eq(groupLeagues.id, l.id));
    });
  });

  app.put("/groups/:id/league/fixtures/:fixtureId/result", { config: writeLimit }, async (req) => {
    const { id, fixtureId } = params(req, LeagueFixtureParams);
    const b = body(req, LeagueResultBody);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id);
      if (l.status === "finished") throw err("INVALID_STATE", "This league is finished");
      const [f] = await tx.select().from(groupLeagueFixtures).where(and(eq(groupLeagueFixtures.id, fixtureId), eq(groupLeagueFixtures.leagueId, l.id))).for("update");
      if (!f) throw err("NOT_FOUND", "Fixture not found");
      // scorers: players of either team; a team's scorers can't add up to more than its goals
      const squad = new Map(
        (await tx.select().from(groupLeagueMembers).where(and(eq(groupLeagueMembers.leagueId, l.id), inArray(groupLeagueMembers.teamId, [f.homeTeamId, f.awayTeamId])))).map((m) => [m.userId, m.teamId]),
      );
      const byTeam = new Map<string, number>();
      const seen = new Set<string>();
      for (const s of b.scorers) {
        const team = squad.get(s.userId);
        if (!team) throw err("VALIDATION", "Scorers must play for one of the two teams");
        if (seen.has(s.userId)) throw err("VALIDATION", "Each scorer once");
        seen.add(s.userId);
        byTeam.set(team, (byTeam.get(team) ?? 0) + s.goals);
      }
      if ((byTeam.get(f.homeTeamId) ?? 0) > b.homeGoals || (byTeam.get(f.awayTeamId) ?? 0) > b.awayGoals) {
        throw err("VALIDATION", "More scorer goals than the team scored");
      }
      await tx.update(groupLeagueFixtures).set({ homeGoals: b.homeGoals, awayGoals: b.awayGoals, playedAt: f.playedAt ?? new Date() }).where(eq(groupLeagueFixtures.id, f.id));
      await tx.delete(groupLeagueScorers).where(eq(groupLeagueScorers.fixtureId, f.id));
      if (b.scorers.length) await tx.insert(groupLeagueScorers).values(b.scorers.map((s) => ({ fixtureId: f.id, userId: s.userId, teamId: squad.get(s.userId)!, goals: s.goals })));
    });
  });

  app.delete("/groups/:id/league/fixtures/:fixtureId/result", { config: writeLimit }, async (req) => {
    const { id, fixtureId } = params(req, LeagueFixtureParams);
    return write(req, id, async (tx) => {
      const l = await requireLeague(tx, id);
      const done = await tx
        .update(groupLeagueFixtures)
        .set({ homeGoals: null, awayGoals: null, playedAt: null })
        .where(and(eq(groupLeagueFixtures.id, fixtureId), eq(groupLeagueFixtures.leagueId, l.id)))
        .returning({ id: groupLeagueFixtures.id });
      if (!done.length) throw err("NOT_FOUND", "Fixture not found");
      await tx.delete(groupLeagueScorers).where(eq(groupLeagueScorers.fixtureId, fixtureId));
    });
  });
}

