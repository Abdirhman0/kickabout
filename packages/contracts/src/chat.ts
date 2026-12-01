// Game & group chat (text only). Rooms: a game (its players/waitlist + organizers) or a group (its members).
import { z } from "zod";
import type { UserRef } from "./groups.ts";

export const CHAT_MAX_LENGTH = 1000;
/** messages per user per minute (all rooms) */
export const CHAT_RATE_PER_MIN = 20;

export const ChatRoomKind = z.enum(["game", "group"]);
export type ChatRoomKind = z.infer<typeof ChatRoomKind>;
export const ChatRoomParams = z.object({ kind: ChatRoomKind, id: z.string().uuid() });
export const ChatMessageParams = ChatRoomParams.extend({ messageId: z.string().uuid() });

export const ChatQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** newer than this ISO time (polling) */
  after: z.string().datetime().optional(),
  /** older than this ISO time (scroll back) */
  before: z.string().datetime().optional(),
});
export const SendChatBody = z.object({ body: z.string().trim().min(1).max(CHAT_MAX_LENGTH) });

export type ChatMessageDTO = {
  id: string;
  author: UserRef | null;
  /** empty when deleted */
  body: string;
  createdAt: string;
  deleted: boolean;
  mine: boolean;
  canDelete: boolean;
};
export type ChatPage = {
  room: { kind: ChatRoomKind; id: string; title: string };
  /** oldest → newest */
  items: ChatMessageDTO[];
  canPost: boolean;
  canModerate: boolean;
  /** pass as `before` to load older messages */
  olderBefore: string | null;
  unread: number;
};
export const chatRoomKey = (kind: ChatRoomKind, id: string) => `${kind}:${id}`;
