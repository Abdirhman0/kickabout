import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** reference routes — owned by the reference workstream (see docs/PLAN.md §8.4). */
export default async function referenceRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
