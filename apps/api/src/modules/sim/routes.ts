import type { FastifyInstance } from "fastify";
import type { Deps } from "../../lib/deps.ts";

/** sim routes — owned by the sim workstream (see docs/PLAN.md §8.4). */
export default async function simRoutes(_app: FastifyInstance, _deps: Deps): Promise<void> {}
