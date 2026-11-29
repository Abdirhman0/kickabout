// Pluggable authorisation for game/group-bound extras. The groups/games tables belong to the v2 Play workstream and
// may not exist yet on this branch: the SQL implementation checks `to_regclass` first and treats a missing table as
// "nobody is a participant" (every game-bound write → 403) instead of crashing.
import { sql } from "drizzle-orm";
import type { DbOrTx } from "@pw/db";

export interface GameAccess {
  /** Organizer/co-organizer, or a player with status in/waitlist. */
  isParticipant(userId: string, gameId: string): Promise<boolean>;
  /** Game organizer, or organizer/co-organizer of the game's group. */
  isOrganizer(userId: string, gameId: string): Promise<boolean>;
  /** Everyone whose open screens should refresh (players in/waitlist + organizers). */
  participantIds(gameId: string): Promise<string[]>;
  /** Confirmed players ("in"), in join order — the people who split the cost. */
  playerIds(gameId: string): Promise<string[]>;
}

export interface GroupAccess {
  isMember(userId: string, groupId: string): Promise<boolean>;
  isOrganizer(userId: string, groupId: string): Promise<boolean>;
  memberIds(groupId: string): Promise<string[]>;
}

export type ExtrasAccess = { game: GameAccess; group: GroupAccess };

const PARTICIPANT_STATUSES = sql.raw(`('in','waitlist')`);

/** Implementation over the v2 tables `games`, `game_players`, `group_members` (see the groups/games migration). */
export function sqlExtrasAccess(db: DbOrTx): ExtrasAccess {
  const present = new Set<string>();
  const has = async (...tables: string[]): Promise<boolean> => {
    for (const t of tables) {
      if (present.has(t)) continue;
      const rows = (await db.execute(sql`select to_regclass(${`public.${t}`}) is not null as ok`)) as unknown as { ok: boolean }[];
      if (!rows[0]?.ok) return false;
      present.add(t);
    }
    return true;
  };
  const ids = async (q: ReturnType<typeof sql>): Promise<string[]> =>
    ((await db.execute(q)) as unknown as { user_id: string | null }[]).map((r) => r.user_id).filter((x): x is string => !!x);
  const yes = async (q: ReturnType<typeof sql>): Promise<boolean> => ((await db.execute(q)) as unknown as { ok: boolean }[])[0]?.ok === true;

  const managerIds = async (gameId: string): Promise<string[]> => {
    if (!(await has("games"))) return [];
    const organizer = await ids(sql`select organizer_user_id as user_id from games where id = ${gameId}`);
    if (!(await has("group_members"))) return organizer;
    const groupManagers = await ids(sql`
      select m.user_id from games g join group_members m on m.group_id = g.group_id
      where g.id = ${gameId} and m.role in ('organizer','co_organizer')`);
    return [...new Set([...organizer, ...groupManagers])];
  };

  const game: GameAccess = {
    async isOrganizer(userId, gameId) {
      return (await managerIds(gameId)).includes(userId);
    },
    async isParticipant(userId, gameId) {
      if (await game.isOrganizer(userId, gameId)) return true;
      if (!(await has("game_players"))) return false;
      return yes(sql`select exists(select 1 from game_players where game_id = ${gameId} and user_id = ${userId}
        and status in ${PARTICIPANT_STATUSES}) as ok`);
    },
    async participantIds(gameId) {
      const managers = await managerIds(gameId);
      if (!(await has("game_players"))) return managers;
      const players = await ids(sql`select user_id from game_players where game_id = ${gameId} and status in ${PARTICIPANT_STATUSES}`);
      return [...new Set([...players, ...managers])];
    },
    async playerIds(gameId) {
      if (!(await has("game_players"))) return [];
      return ids(sql`select user_id from game_players where game_id = ${gameId} and status = 'in' order by queued_at, user_id`);
    },
  };

  const group: GroupAccess = {
    async isMember(userId, groupId) {
      if (!(await has("group_members"))) return false;
      return yes(sql`select exists(select 1 from group_members where group_id = ${groupId} and user_id = ${userId}) as ok`);
    },
    async isOrganizer(userId, groupId) {
      if (!(await has("group_members"))) return false;
      return yes(sql`select exists(select 1 from group_members where group_id = ${groupId} and user_id = ${userId}
        and role in ('organizer','co_organizer')) as ok`);
    },
    async memberIds(groupId) {
      if (!(await has("group_members"))) return [];
      return ids(sql`select user_id from group_members where group_id = ${groupId}`);
    },
  };
  return { game, group };
}

/** In-memory double for tests (and for wiring the frontend before the games tables land). */
export class MemoryExtrasAccess implements ExtrasAccess {
  games = new Map<string, { organizers: Set<string>; players: string[]; waitlist: Set<string> }>();
  groups = new Map<string, { organizers: Set<string>; members: Set<string> }>();

  addGame(gameId: string, organizerId: string, players: string[] = [], waitlist: string[] = []): this {
    this.games.set(gameId, { organizers: new Set([organizerId]), players: [...players], waitlist: new Set(waitlist) });
    return this;
  }
  addGroup(groupId: string, organizerId: string, members: string[] = []): this {
    this.groups.set(groupId, { organizers: new Set([organizerId]), members: new Set([organizerId, ...members]) });
    return this;
  }

  game: GameAccess = {
    isOrganizer: async (u, g) => this.games.get(g)?.organizers.has(u) ?? false,
    isParticipant: async (u, g) => {
      const x = this.games.get(g);
      return !!x && (x.organizers.has(u) || x.players.includes(u) || x.waitlist.has(u));
    },
    participantIds: async (g) => {
      const x = this.games.get(g);
      return x ? [...new Set([...x.players, ...x.waitlist, ...x.organizers])] : [];
    },
    playerIds: async (g) => [...(this.games.get(g)?.players ?? [])],
  };
  group: GroupAccess = {
    isMember: async (u, g) => this.groups.get(g)?.members.has(u) ?? false,
    isOrganizer: async (u, g) => this.groups.get(g)?.organizers.has(u) ?? false,
    memberIds: async (g) => [...(this.groups.get(g)?.members ?? [])],
  };
}
