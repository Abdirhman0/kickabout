import { z } from "zod";

/** Room names: "live" | "fixture:{id}" | "user" | "dev". */
export const Room = z.string().regex(/^(live|user|dev|fixture:[0-9a-f-]{36})$/);
export type Room = z.infer<typeof Room>;

export const ClientMessage = z.discriminatedUnion("op", [
  z.object({ op: z.literal("sub"), room: Room }),
  z.object({ op: z.literal("unsub"), room: Room }),
  z.object({ op: z.literal("ping") }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export type ServerMessage =
  | { op: "snapshot"; room: string; data: unknown }
  | { op: "event"; room: string; envelope: unknown }
  | { op: "pong" }
  | { op: "error"; code: string; message: string };

export const WS_HEARTBEAT_MS = 25_000;
export const WS_IDLE_TIMEOUT_MS = 60_000;
export const WS_MAX_ROOMS = 50;
