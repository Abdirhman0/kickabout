import { startOutboxPublisher } from "@pw/db";
import type { Logger } from "@pw/runtime";
import type { Deps } from "./lib/deps.ts";
import { jobs as moduleJobs } from "./modules/index.ts";

/**
 * Background loops owned by the api process:
 *  - outbox publisher (api writes Play events to the outbox inside its transactions)
 *  - module jobs (e.g. reservation/challenge expiry every minute) — registered in modules/index.ts
 */
export function startBackgroundJobs(deps: Deps, log: Logger): () => void {
  const stops: (() => void)[] = [];
  stops.push(startOutboxPublisher(deps.db, deps.redis, { onError: (e) => log.error("outbox", { e: String(e) }) }));
  for (const j of moduleJobs) {
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await j.run(deps);
      } catch (e) {
        log.error(`job ${j.name}`, { e: String(e) });
      } finally {
        running = false;
      }
    };
    const t = setInterval(run, j.everyMs);
    void run();
    stops.push(() => clearInterval(t));
  }
  return () => stops.forEach((s) => s());
}
