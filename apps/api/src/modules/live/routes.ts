import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** live routes — owned by the live workstream (see docs/PLAN.md §8.4). */
export default async function liveRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
