import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z, ZodError, type ZodType } from "zod";
import { AppError, err } from "@pw/contracts";

/** Parse with zod; throws VALIDATION AppError on failure. */
export function parse<T extends ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw err("VALIDATION", "Invalid input", r.error.issues);
  return r.data;
}

export const body = <T extends ZodType>(req: FastifyRequest, schema: T): z.infer<T> => parse(schema, req.body ?? {});
export const query = <T extends ZodType>(req: FastifyRequest, schema: T): z.infer<T> => parse(schema, req.query ?? {});
export const params = <T extends ZodType>(req: FastifyRequest, schema: T): z.infer<T> => parse(schema, req.params ?? {});

export const IdParam = z.object({ id: z.string().uuid() });

/** Route config: writes 60/min/user (falls back to IP). */
export const writeLimit = { rateLimit: { max: 60, timeWindow: "1 minute" } };
/** Route config: auth 10/min/IP. */
export const authLimit = { rateLimit: { max: 10, timeWindow: "1 minute", keyGenerator: (req: FastifyRequest) => req.ip } };
/**
 * Login: 10/min per account email (after the body is parsed), so rotating or spoofed client IPs
 * (X-Forwarded-For) can't brute-force one account. Falls back to the IP when no email is given.
 */
export const loginLimit = {
  rateLimit: {
    max: 10,
    timeWindow: "1 minute",
    hook: "preHandler" as const,
    keyGenerator: (req: FastifyRequest) => {
      const email = (req.body as { email?: unknown } | undefined)?.email;
      return typeof email === "string" && email.trim() ? `login:${email.trim().toLowerCase()}` : `ip:${req.ip}`;
    },
  },
};

function pgCode(e: unknown): string | undefined {
  const c = (e as { cause?: { code?: string }; code?: string } | null) ?? null;
  return c?.cause?.code ?? (typeof c?.code === "string" && /^[0-9A-Z]{5}$/.test(c.code) ? c.code : undefined);
}

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((e: FastifyError | AppError | Error, req: FastifyRequest, reply: FastifyReply) => {
    if (e instanceof AppError) {
      return reply.code(e.status).send({ error: { code: e.code, message: e.message, details: e.details } });
    }
    if (e instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION", message: "Invalid input", details: e.issues } });
    }
    const fe = e as FastifyError;
    if (fe.statusCode === 429) {
      return reply.code(429).send({ error: { code: "RATE_LIMITED", message: "Too many requests" } });
    }
    const code = pgCode(e);
    if (code === "23P01") return reply.code(409).send({ error: { code: "SLOT_TAKEN", message: "This slot was just taken" } });
    if (code === "23505") return reply.code(409).send({ error: { code: "CONFLICT", message: "Already exists" } });
    if (code === "22P02") return reply.code(400).send({ error: { code: "BAD_REQUEST", message: "Malformed identifier" } });
    if (fe.statusCode && fe.statusCode < 500) {
      return reply.code(fe.statusCode).send({ error: { code: fe.code ?? "BAD_REQUEST", message: fe.message } });
    }
    req.log.error(e);
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: "NOT_FOUND", message: "Route not found" } }));
}
