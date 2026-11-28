import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** search routes — owned by the search workstream (see docs/PLAN.md §8.4). */
export default async function searchRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
