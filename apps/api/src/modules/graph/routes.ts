import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** graph routes — owned by the graph workstream (see docs/PLAN.md §8.4). */
export default async function graphRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
