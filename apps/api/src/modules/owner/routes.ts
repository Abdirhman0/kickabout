import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** owner routes — owned by the owner workstream (see docs/PLAN.md §8.4). */
export default async function ownerRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
