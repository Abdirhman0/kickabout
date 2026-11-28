import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** dev routes — owned by the dev workstream (see docs/PLAN.md §8.4). */
export default async function devRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
