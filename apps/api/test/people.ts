// Shared helpers for tests that need many users and quick pickup games (notifications, chat, stats, invites, leagues).
import { eq } from "drizzle-orm";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { gamePlayers, games, users } from "@pw/db";
import type { Harness } from "./harness.ts";

// Registration is limited per IP: every test user gets its own address.
let n = 0;
export async function registerUser(app: FastifyInstance, over: Record<string, unknown> = {}) {
  const ip = `10.77.${Math.floor(n / 250)}.${(n % 250) + 1}`;
  let cookie = "";
  const send = async (method: string, url: string, payload?: unknown): Promise<LightMyRequestResponse> => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as Record<string, unknown> | undefined, headers: cookie ? { cookie } : {}, remoteAddress: ip });
    const set = res.headers["set-cookie"];
    if (set) {
      const first = (Array.isArray(set) ? set : [set])[0]!.split(";")[0]!;
      cookie = first.endsWith("=") ? "" : first;
    }
    return res;
  };
  const c = {
    get: (u: string) => send("GET", u),
    post: (u: string, b?: unknown) => send("POST", u, b ?? {}),
    patch: (u: string, b?: unknown) => send("PATCH", u, b ?? {}),
    put: (u: string, b?: unknown) => send("PUT", u, b ?? {}),
    del: (u: string, b?: unknown) => send("DELETE", u, b),
  };
  const res = await c.post("/api/auth/register", { email: `ppl${Date.now()}${n++}@test.local`, password: "password123", displayName: "Tester", locale: "en", consent: true, ...over });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  return { c, me: res.json() as { id: string; email: string } };
}
export type U = Awaited<ReturnType<typeof registerUser>>;

export const BEACH = { lat: 29.34017, lng: 48.08991 };
export const hoursFromNow = (x: number) => new Date(Date.now() + x * 3600e3);
export const setRole = (h: Harness, id: string, role: "player" | "coach" | "owner" | "admin") => h.db.update(users).set({ role }).where(eq(users.id, id));

/** Inserts a pickup game directly with these players "in" (and an optional organizer / group). */
export async function quickGame(
  h: Harness,
  o: { startsAt: Date; status?: "scheduled" | "full" | "cancelled" | "done"; players: U[]; organizer?: U | null; groupId?: string | null; title?: string; maxPlayers?: number },
): Promise<string> {
  const [g] = await h.db
    .insert(games)
    .values({
      startsAt: o.startsAt, durationMin: 60, timezone: "Asia/Kuwait", geom: BEACH, placeName: "Salmiya beach", title: o.title ?? "",
      maxPlayers: o.maxPlayers ?? 10, minPlayers: 2, status: o.status ?? "scheduled", organizerUserId: o.organizer?.me.id ?? null, groupId: o.groupId ?? null,
    })
    .returning({ id: games.id });
  if (o.players.length) await h.db.insert(gamePlayers).values(o.players.map((u) => ({ gameId: g!.id, userId: u.me.id, status: "in" as const })));
  return g!.id;
}
