import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** play routes — owned by the play workstream (see docs/PLAN.md §8.4). */
export default async function playRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
