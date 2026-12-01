import { z } from "zod";

export const ErrorCode = z.enum([
  "BAD_REQUEST",
  "VALIDATION",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "INTERNAL",
  "UNAVAILABLE",
  // domain
  "EMAIL_TAKEN",
  "INVALID_CREDENTIALS",
  "CONSENT_REQUIRED",
  "ALREADY_IN_TEAM",
  "NOT_LEADER",
  "LEADER_MUST_TRANSFER",
  "TEAM_BLOCKED",
  "SLOT_TAKEN",
  "SLOT_IN_PAST",
  "AVAILABILITY_LOCKED",
  "CHALLENGE_EXPIRED",
  "INVALID_STATE",
  "PITCH_UNCLAIMED",
  "BUDGET_EXHAUSTED",
  "DEV_TOOLS_DISABLED",
  // v2 groups & games
  "NOT_ORGANIZER",
  "LAST_ORGANIZER",
  "ALREADY_MEMBER",
  "ALREADY_IN_CLUB",
  "GAME_FULL",
  "GAME_CLOSED",
  // admin
  "LAST_ADMIN",
  // social
  "FOLLOW_NOT_ALLOWED",
  "BLOCKED",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiError = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});
export type ApiError = z.infer<typeof ApiError>;

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const httpStatusFor: Partial<Record<ErrorCode, number>> = {
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_LEADER: 403,
  DEV_TOOLS_DISABLED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EMAIL_TAKEN: 409,
  ALREADY_IN_TEAM: 409,
  SLOT_TAKEN: 409,
  INVALID_STATE: 409,
  NOT_ORGANIZER: 403,
  LAST_ORGANIZER: 409,
  ALREADY_MEMBER: 409,
  ALREADY_IN_CLUB: 409,
  GAME_FULL: 409,
  GAME_CLOSED: 409,
  LAST_ADMIN: 409,
  FOLLOW_NOT_ALLOWED: 403,
  BLOCKED: 403,
  RATE_LIMITED: 429,
  BUDGET_EXHAUSTED: 429,
  UNAVAILABLE: 503,
  INTERNAL: 500,
};

export const err = (code: ErrorCode, message: string, details?: unknown) =>
  new AppError(code, message, httpStatusFor[code] ?? 400, details);
