import { inArray } from "drizzle-orm";
import { err } from "@pw/contracts";
import { users, type DbOrTx } from "@pw/db";
import { createAladhanClient, createOpenMeteoClient, type AladhanClient, type FetchLike, type OpenMeteoClient } from "@pw/providers";
import type { Deps } from "../../lib/deps.ts";
import { sqlExtrasAccess, type ExtrasAccess } from "./access.ts";

export type ExtrasContext = { access: ExtrasAccess; openMeteo: OpenMeteoClient; aladhan: AladhanClient; now: () => Date };

const overrides = new WeakMap<Deps, { access?: ExtrasAccess; fetchImpl?: FetchLike; now?: () => Date }>();
const built = new WeakMap<Deps, ExtrasContext>();

/** Test/integration hook: swap the access check or the HTTP fetch used by the weather/prayer clients. */
export function configureExtras(deps: Deps, o: { access?: ExtrasAccess; fetchImpl?: FetchLike; now?: () => Date }): void {
  overrides.set(deps, { ...overrides.get(deps), ...o });
  built.delete(deps);
}

export function extrasContext(deps: Deps): ExtrasContext {
  let c = built.get(deps);
  if (!c) {
    const o = overrides.get(deps) ?? {};
    c = {
      access: o.access ?? sqlExtrasAccess(deps.db),
      openMeteo: createOpenMeteoClient({ redis: deps.redis, fetchImpl: o.fetchImpl }),
      aladhan: createAladhanClient({ redis: deps.redis, fetchImpl: o.fetchImpl }),
      now: o.now ?? (() => new Date()),
    };
    built.set(deps, c);
  }
  return c;
}

export async function requireGameParticipant(c: ExtrasContext, userId: string, gameId: string): Promise<void> {
  if (!(await c.access.game.isParticipant(userId, gameId))) throw err("FORBIDDEN", "Only this game's players can do this");
}
export async function requireGameOrganizer(c: ExtrasContext, userId: string, gameId: string): Promise<void> {
  if (!(await c.access.game.isOrganizer(userId, gameId))) throw err("FORBIDDEN", "Only this game's organizers can do this");
}

export async function displayNames(db: DbOrTx, ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return new Map();
  const rows = await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, uniq));
  return new Map(rows.map((r) => [r.id, r.name]));
}
