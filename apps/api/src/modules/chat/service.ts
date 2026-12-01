// Chat rooms: who reads, posts and moderates a game or group chat, and who is told about new messages.
import { and, eq, inArray } from "drizzle-orm";
import { err, type ChatRoomKind } from "@pw/contracts";
import { gamePlayers, games, groups, type DbOrTx } from "@pw/db";
import { globalRole } from "../../lib/roles.ts";
import { canManageGame, gameLabel, gameManagerIds, loadGame } from "../games/service.ts";
import { groupMemberIds, groupOrganizerIds, groupRoleOf, liveGroup } from "../groups/service.ts";

export type ChatRoom = {
  kind: ChatRoomKind;
  id: string;
  title: string;
  url: string;
  groupIds: string[];
  canRead: boolean;
  canPost: boolean;
  canModerate: boolean;
};

/** Game chat: its players (in + waitlist) and organizers. Group chat: its members. Admins read and moderate both. */
export async function chatRoom(db: DbOrTx, kind: ChatRoomKind, id: string, viewerId: string): Promise<ChatRoom> {
  const account = await globalRole(db, viewerId);
  if (kind === "game") {
    const g = await loadGame(db, id);
    const [p] = await db
      .select({ status: gamePlayers.status })
      .from(gamePlayers)
      .where(and(eq(gamePlayers.gameId, id), eq(gamePlayers.userId, viewerId), inArray(gamePlayers.status, ["in", "waitlist"])));
    const manager = await canManageGame(db, g, viewerId);
    const participant = !!p || g.organizerUserId === viewerId || (manager && account !== "admin");
    return {
      kind, id, title: gameLabel(g), url: `/play/games/${id}`, groupIds: g.groupId ? [g.groupId] : [],
      canRead: participant || manager, canPost: participant || manager, canModerate: manager,
    };
  }
  const g = await liveGroup(db, id);
  const role = await groupRoleOf(db, id, viewerId);
  const admin = account === "admin";
  const moderator = admin || role === "organizer" || role === "co_organizer" || (account === "coach" && !!role);
  return {
    kind, id, title: g.name, url: `/play/groups/${id}`, groupIds: [id],
    canRead: !!role || admin, canPost: !!role || admin, canModerate: moderator,
  };
}

export async function requireChatRoom(db: DbOrTx, kind: ChatRoomKind, id: string, viewerId: string): Promise<ChatRoom> {
  const room = await chatRoom(db, kind, id, viewerId);
  // not a member: the room does not exist for you (no leaking of game/group chats)
  if (!room.canRead) throw err("NOT_FOUND", "Chat not found");
  return room;
}

/** Everyone who can read the room (for realtime refresh and the batched notification). */
export async function chatAudience(db: DbOrTx, kind: ChatRoomKind, id: string): Promise<string[]> {
  if (kind === "game") {
    const [g] = await db.select().from(games).where(eq(games.id, id));
    if (!g) return [];
    const players = await db.select({ userId: gamePlayers.userId }).from(gamePlayers).where(and(eq(gamePlayers.gameId, id), inArray(gamePlayers.status, ["in", "waitlist"])));
    return [...new Set([...players.map((p) => p.userId), ...(await gameManagerIds(db, g))])];
  }
  const [g] = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, id));
  if (!g) return [];
  return [...new Set([...(await groupMemberIds(db, [id])), ...(await groupOrganizerIds(db, [id]))])];
}
