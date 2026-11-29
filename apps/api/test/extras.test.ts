import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { GameCostsDTO, GameItemsDTO, PollDTO, PrayerClashDTO, WeatherDTO } from "@pw/contracts";
import { notifications } from "@pw/db";
import type { FetchLike } from "@pw/providers";
import { createHarness, type Harness } from "./harness.ts";
import { MemoryExtrasAccess, sqlExtrasAccess } from "../src/modules/extras/access.ts";
import { configureExtras } from "../src/modules/extras/context.ts";

let h: Harness;
const access = new MemoryExtrasAccess();
const fx = (name: string) => readFileSync(join(import.meta.dirname, "../../../packages/providers/test/fixtures", name), "utf8");
const upstream: string[] = [];

/** Recorded provider responses keyed by host (no network in tests). */
const fetchImpl: FetchLike = async (url) => {
  upstream.push(url);
  const body = url.includes("open-meteo") ? hotForecast() : url.includes("method=13") ? fx("aladhan-istanbul.json") : fx("aladhan-salmiya.json");
  return { status: 200, headers: { get: () => null }, json: async () => JSON.parse(body) as unknown, text: async () => body, arrayBuffer: async () => new ArrayBuffer(0) };
};
/** The recorded Salmiya forecast shifted +20 °C (a July day) so heat logic triggers. */
function hotForecast(): string {
  const j = JSON.parse(fx("openmeteo-salmiya.json")) as { hourly: { temperature_2m: number[]; apparent_temperature: number[] } };
  j.hourly.temperature_2m = j.hourly.temperature_2m.map((t) => +(t + 20).toFixed(1));
  j.hourly.apparent_temperature = j.hourly.apparent_temperature.map((t) => +(t + 20).toFixed(1));
  return JSON.stringify(j);
}

let ipSeq = 1;
function ipClient() {
  const ip = `10.31.${Math.floor(ipSeq / 250)}.${ipSeq++ % 250}`;
  let cookie = "";
  const send = async (method: string, url: string, payload?: unknown) => {
    const res = await h.app.inject({ method: method as "GET", url, payload: payload as Record<string, unknown> | undefined, headers: cookie ? { cookie } : {}, remoteAddress: ip });
    const set = res.headers["set-cookie"];
    if (set) cookie = (Array.isArray(set) ? set : [set])[0]!.split(";")[0]!;
    return res;
  };
  return {
    get: (u: string) => send("GET", u),
    post: (u: string, b?: unknown) => send("POST", u, b ?? {}),
    put: (u: string, b?: unknown) => send("PUT", u, b ?? {}),
    del: (u: string) => send("DELETE", u),
  };
}
type Client = ReturnType<typeof ipClient>;
async function person(name: string) {
  const c = ipClient();
  const res = await c.post("/api/auth/register", { email: `x${ipSeq}-${Date.now()}@test.local`, password: "password123", displayName: name, locale: "en", consent: true });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  return { c, id: (res.json() as { id: string }).id };
}
async function eventsFor(kind: string, userId: string): Promise<number> {
  const rows = (await h.db.execute(sql`select count(*)::int as n from outbox where channel = ${`rt:user:${userId}`} and envelope->'payload'->>'kind' = ${kind}`)) as unknown as { n: number }[];
  return rows[0]!.n;
}

let org: { c: Client; id: string };
let p1: { c: Client; id: string };
let p2: { c: Client; id: string };
let outsider: { c: Client; id: string };
const gameId = randomUUID();
const groupId = randomUUID();

beforeAll(async () => {
  h = await createHarness({ redisDb: 31 });
  org = await person("Organizer");
  p1 = await person("Player One");
  p2 = await person("Player Two");
  outsider = await person("Outsider");
  access.addGame(gameId, org.id, [org.id, p1.id, p2.id]).addGroup(groupId, org.id, [p1.id]);
  configureExtras(h.deps, { access, fetchImpl, now: () => new Date("2026-11-30T03:00:00Z") });
});
afterAll(async () => {
  await h?.close();
});

describe("auth", () => {
  it("requires a session", async () => {
    const anon = ipClient();
    expect((await anon.get("/api/me/extras-layout")).statusCode).toBe(401);
    expect((await anon.get(`/api/extras/games/${gameId}/costs`)).statusCode).toBe(401);
  });
});

describe("fair teams", () => {
  it("returns two deterministic sides", async () => {
    const players = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, level: 1 + (i % 5), position: i < 2 ? "GK" : "MF" }));
    const a = await p1.c.post("/api/extras/fair-teams", { players, seed: 99 });
    const b = await p1.c.post("/api/extras/fair-teams", { players, seed: 99 });
    expect(a.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    expect(a.json().sides[0].positions.GK).toBe(1);
    expect(typeof (await p1.c.post("/api/extras/fair-teams", { players })).json().seed).toBe("number");
    expect((await p1.c.post("/api/extras/fair-teams", { players: [{ id: "a" }, { id: "a" }] })).statusCode).toBe(400);
  });
});

describe("weather + prayer", () => {
  it("warns about heat and suggests cooler hours; cached per point", async () => {
    upstream.length = 0;
    const url = `/api/extras/weather?lat=29.33&lng=48.08&at=${encodeURIComponent("2026-11-30T12:00:00+03:00")}`;
    const res = await p1.c.get(url);
    expect(res.statusCode).toBe(200);
    const w = res.json() as WeatherDTO;
    expect(w).toMatchObject({ heatRisk: "caution", timezone: "Asia/Kuwait", sunset: "2026-11-30T13:49:00.000Z", source: "open-meteo" });
    expect(w.coolerSlots.length).toBe(3);
    await p2.c.get(url);
    expect(upstream.filter((u) => u.includes("open-meteo"))).toHaveLength(1);
    expect((await p1.c.get(`/api/extras/weather?lat=29.33&lng=48.08&at=${encodeURIComponent("2027-03-01T12:00:00Z")}`)).statusCode).toBe(400);
  });

  it("returns prayer times and flags clashes", async () => {
    const pt = await p1.c.get("/api/extras/prayer-times?lat=29.33&lng=48.08&date=2026-11-30");
    expect(pt.statusCode).toBe(200);
    expect(pt.json().method.id).toBe(9);
    expect(upstream.some((u) => u.includes("method=9"))).toBe(true);
    const clash = (await p1.c.get(`/api/extras/prayer-clash?lat=29.33&lng=48.08&start=${encodeURIComponent("2026-11-30T14:00:00+03:00")}&durationMin=90`)).json() as PrayerClashDTO;
    expect(clash.clashes.map((c) => c.name)).toEqual(["Asr"]);
    expect(clash.clear).toBe(false);
    const free = (await p1.c.get(`/api/extras/prayer-clash?lat=29.33&lng=48.08&start=${encodeURIComponent("2026-11-30T19:00:00+03:00")}&durationMin=60`)).json() as PrayerClashDTO;
    expect(free.clear).toBe(true);
    const ist = await p1.c.get("/api/extras/prayer-times?lat=41.01&lng=28.98&date=2026-11-30");
    expect(ist.json().method.id).toBe(13);
  });
});

describe("cost splitter", () => {
  const base = () => `/api/extras/games/${gameId}/costs`;

  it("is empty until the organizer sets it; players cannot edit; outsiders cannot read", async () => {
    const empty = (await p1.c.get(base())).json() as GameCostsDTO;
    expect(empty).toMatchObject({ configured: false, totalMinor: null, canEdit: false });
    expect(empty.players.map((p) => p.userId)).toEqual([org.id, p1.id, p2.id]);
    expect((await p1.c.put(base(), { mode: "total", amountMinor: 10000, currency: "KWD" })).statusCode).toBe(403);
    expect((await outsider.c.get(base())).statusCode).toBe(403);
  });

  it("splits a total, marks paid and emits live refreshes", async () => {
    const res = await org.c.put(base(), { mode: "total", amountMinor: 10000, currency: "kwd", note: "Pitch 10 KD", players: [{ userId: p1.id, paid: true }] });
    expect(res.statusCode).toBe(200);
    const d = res.json() as GameCostsDTO;
    expect(d).toMatchObject({ configured: true, currency: "KWD", totalMinor: 10000, collectedMinor: 3333, outstandingMinor: 6667, canEdit: true });
    expect(d.players.map((p) => p.shareMinor)).toEqual([3334, 3333, 3333]);
    expect(d.players.find((p) => p.userId === p1.id)).toMatchObject({ paid: true, displayName: "Player One" });
    expect(await eventsFor("extras.costs.changed", p2.id)).toBe(1);

    const tick = (await org.c.put(`${base()}/players/${p2.id}`, { paid: true })).json() as GameCostsDTO;
    expect(tick.collectedMinor).toBe(6666);
    expect((await p1.c.put(`${base()}/players/${p1.id}`, { paid: false })).statusCode).toBe(403); // players never mark themselves
    expect((await org.c.put(`${base()}/players/${outsider.id}`, { paid: true })).statusCode).toBe(404);
    expect((await org.c.put(base(), { mode: "total", amountMinor: 1, currency: "KWD", players: [{ userId: outsider.id, paid: true }] })).statusCode).toBe(400);
  });

  it("supports a per-player price", async () => {
    const d = (await org.c.put(base(), { mode: "per_player", amountMinor: 1500, currency: "KWD" })).json() as GameCostsDTO;
    expect(d.totalMinor).toBe(4500);
    expect(d.players.every((p) => p.shareMinor === 1500)).toBe(true);
    expect(d.collectedMinor).toBe(3000); // p1 + p2 still paid
    const cleared = (await org.c.del(base())).json() as GameCostsDTO;
    expect(cleared.configured).toBe(false);
    expect(cleared.collectedMinor).toBe(0);
  });
});

describe("best-day poll", () => {
  const future = (days: number) => new Date(Date.now() + days * 86400e3).toISOString();
  let poll: PollDTO;

  it("only organizers create; 2–7 future options", async () => {
    const options = [{ startsAt: future(3) }, { startsAt: future(2), durationMin: 90 }, { startsAt: future(4) }];
    expect((await p1.c.post("/api/extras/polls", { scope: "game", scopeId: gameId, options })).statusCode).toBe(403);
    expect((await org.c.post("/api/extras/polls", { scope: "game", scopeId: gameId, options: options.slice(0, 1) })).statusCode).toBe(400);
    expect((await org.c.post("/api/extras/polls", { scope: "game", scopeId: gameId, options: [{ startsAt: future(-1) }, { startsAt: future(1) }] })).statusCode).toBe(400);
    const res = await org.c.post("/api/extras/polls", { scope: "game", scopeId: gameId, title: "Next week", options });
    expect(res.statusCode).toBe(201);
    poll = res.json() as PollDTO;
    expect(poll.options.map((o) => o.startsAt)).toEqual([...options.map((o) => o.startsAt)].sort());
    expect(poll).toMatchObject({ status: "open", winningOptionId: null, canManage: true });
    const notes = await h.db.select().from(notifications).where(sql`${notifications.userId} = ${p1.id} and ${notifications.kind} = 'extras.poll.created'`);
    expect(notes).toHaveLength(1);
  });

  it("members vote (multi-select, replaceable); outsiders cannot", async () => {
    const [o0, o1, o2] = poll.options;
    const v1 = (await p1.c.put(`/api/extras/polls/${poll.id}/vote`, { optionIds: [o0!.id, o1!.id] })).json() as PollDTO;
    expect(v1.options.map((o) => o.votes)).toEqual([1, 1, 0]);
    expect(v1.options[0]!.mine).toBe(true);
    const v2 = (await p2.c.put(`/api/extras/polls/${poll.id}/vote`, { optionIds: [o1!.id] })).json() as PollDTO;
    expect(v2.winningOptionId).toBe(o1!.id);
    expect(v2.voterCount).toBe(2);
    const v3 = (await p1.c.put(`/api/extras/polls/${poll.id}/vote`, { optionIds: [o2!.id] })).json() as PollDTO;
    expect(v3.options.map((o) => o.votes)).toEqual([0, 1, 1]);
    expect(v3.winningOptionId).toBe(o1!.id); // tie → earliest
    expect((await outsider.c.put(`/api/extras/polls/${poll.id}/vote`, { optionIds: [o0!.id] })).statusCode).toBe(403);
    expect((await outsider.c.get(`/api/extras/polls/${poll.id}`)).statusCode).toBe(403);
    expect((await p1.c.put(`/api/extras/polls/${poll.id}/vote`, { optionIds: [randomUUID()] })).statusCode).toBe(400);
    const list = (await p2.c.get(`/api/extras/polls?scope=game&scopeId=${gameId}`)).json() as PollDTO[];
    expect(list.map((p) => p.id)).toEqual([poll.id]);
  });

  it("organizer closes; voting is then refused", async () => {
    expect((await p1.c.post(`/api/extras/polls/${poll.id}/close`, {})).statusCode).toBe(403);
    const closed = (await org.c.post(`/api/extras/polls/${poll.id}/close`, {})).json() as PollDTO;
    expect(closed).toMatchObject({ status: "closed", winningOptionId: poll.options[1]!.id });
    expect((await p1.c.put(`/api/extras/polls/${poll.id}/vote`, { optionIds: [] })).statusCode).toBe(409);
    expect((await org.c.post(`/api/extras/polls/${poll.id}/close`, {})).statusCode).toBe(409);
    expect(await eventsFor("extras.poll.changed", p2.id)).toBeGreaterThanOrEqual(4);
  });

  it("works for groups too", async () => {
    const res = await org.c.post("/api/extras/polls", { scope: "group", scopeId: groupId, options: [{ startsAt: future(5) }, { startsAt: future(6) }] });
    expect(res.statusCode).toBe(201);
    const id = (res.json() as PollDTO).id;
    expect((await p1.c.put(`/api/extras/polls/${id}/vote`, { optionIds: [(res.json() as PollDTO).options[0]!.id] })).statusCode).toBe(200);
    expect((await p2.c.get(`/api/extras/polls/${id}`)).statusCode).toBe(403); // p2 plays the game but is not in the group
    expect((await org.c.del(`/api/extras/polls/${id}`)).statusCode).toBe(200);
    expect((await org.c.get(`/api/extras/polls/${id}`)).statusCode).toBe(404);
  });
});

describe("who brings what", () => {
  const base = () => `/api/extras/games/${gameId}/items`;
  let items: GameItemsDTO;

  it("organizer adds and removes items", async () => {
    expect((await p1.c.post(base(), { kind: "ball" })).statusCode).toBe(403);
    expect((await org.c.post(base(), { kind: "custom" })).statusCode).toBe(400);
    await org.c.post(base(), { kind: "ball", quantity: 2 });
    await org.c.post(base(), { kind: "bibs" });
    const res = await org.c.post(base(), { kind: "custom", label: "Speaker" });
    expect(res.statusCode).toBe(201);
    items = res.json() as GameItemsDTO;
    expect(items.items.map((i) => [i.kind, i.label, i.quantity])).toEqual([
      ["ball", null, 2],
      ["bibs", null, 1],
      ["custom", "Speaker", 1],
    ]);
    const after = (await org.c.del(`${base()}/${items.items[2]!.id}`)).json() as GameItemsDTO;
    expect(after.items).toHaveLength(2);
    expect(await eventsFor("extras.items.changed", p1.id)).toBe(4);
  });

  it("claims are exclusive and race-safe", async () => {
    const ball = items.items[0]!.id;
    const [a, b] = await Promise.all([p1.c.post(`${base()}/${ball}/claim`), p2.c.post(`${base()}/${ball}/claim`)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const winner = a.statusCode === 200 ? p1 : p2;
    const loser = winner === p1 ? p2 : p1;
    expect((await winner.c.post(`${base()}/${ball}/claim`)).statusCode).toBe(200); // idempotent
    expect((await loser.c.post(`${base()}/${ball}/unclaim`)).statusCode).toBe(403);
    expect((await outsider.c.post(`${base()}/${ball}/claim`)).statusCode).toBe(403);
    const view = (await p1.c.get(base())).json() as GameItemsDTO;
    expect(view.items[0]!.claimedBy?.userId).toBe(winner.id);
    expect(view.canEdit).toBe(false);
    const released = (await org.c.post(`${base()}/${ball}/unclaim`)).json() as GameItemsDTO; // organizer may release
    expect(released.items[0]!.claimedBy).toBeNull();
    expect((await p1.c.post(`${base()}/${randomUUID()}/claim`)).statusCode).toBe(404);
  });
});

describe("tray layout", () => {
  it("defaults, saves, validates and resets", async () => {
    const d = (await p1.c.get("/api/me/extras-layout")).json();
    expect(d).toMatchObject({ isDefault: true, surfaces: { playHome: ["weather", "prayerTimes"] } });
    const layout = { surfaces: { playHome: ["bestDayPoll", "weather"], gamePage: ["whoBrings", "costSplitter", "fairTeams"] } };
    const saved = await p1.c.put("/api/me/extras-layout", layout);
    expect(saved.statusCode).toBe(200);
    expect((await p1.c.get("/api/me/extras-layout")).json()).toMatchObject({ ...layout, isDefault: false });
    expect((await p2.c.get("/api/me/extras-layout")).json().isDefault).toBe(true);
    expect((await p1.c.put("/api/me/extras-layout", { surfaces: { playHome: ["costSplitter"], gamePage: [] } })).statusCode).toBe(400);
    expect((await p1.c.put("/api/me/extras-layout", { surfaces: { playHome: ["nope"], gamePage: [] } })).statusCode).toBe(400);
    expect(await eventsFor("extras.layout.changed", p1.id)).toBe(1);
    expect((await p1.c.del("/api/me/extras-layout")).json().isDefault).toBe(true);
    expect((await p1.c.get("/api/me/extras-layout")).json().isDefault).toBe(true);
  });
});

describe("SQL access implementation", () => {
  it("denies everything while the games tables are absent", async () => {
    const a = sqlExtrasAccess(h.db);
    expect(await a.game.isParticipant(org.id, gameId)).toBe(false);
    expect(await a.game.participantIds(gameId)).toEqual([]);
    expect(await a.group.isMember(org.id, groupId)).toBe(false);
  });

  it("reads games / game_players / group_members once they exist", async () => {
    // Minimal stand-ins for the v2 groups/games tables (same column names as that workstream's migration).
    await h.db.execute(sql`create table games (id uuid primary key, group_id uuid, organizer_user_id uuid)`);
    await h.db.execute(sql`create table game_players (game_id uuid, user_id uuid, status text, queued_at timestamptz default now(), primary key (game_id, user_id))`);
    await h.db.execute(sql`create table group_members (group_id uuid, user_id uuid, role text, primary key (group_id, user_id))`);
    await h.db.execute(sql`insert into games values (${gameId}, ${groupId}, ${org.id})`);
    await h.db.execute(sql`insert into game_players (game_id, user_id, status, queued_at) values
      (${gameId}, ${p1.id}, 'in', now() - interval '2 min'), (${gameId}, ${p2.id}, 'waitlist', now()), (${gameId}, ${outsider.id}, 'left', now())`);
    await h.db.execute(sql`insert into group_members values (${groupId}, ${org.id}, 'organizer'), (${groupId}, ${outsider.id}, 'co_organizer')`);
    const a = sqlExtrasAccess(h.db);
    expect(await a.game.isOrganizer(org.id, gameId)).toBe(true);
    expect(await a.game.isOrganizer(outsider.id, gameId)).toBe(true); // group co-organizer manages the group's games
    expect(await a.game.isOrganizer(p1.id, gameId)).toBe(false);
    expect(await a.game.isParticipant(p2.id, gameId)).toBe(true);
    expect(await a.game.playerIds(gameId)).toEqual([p1.id]);
    expect((await a.game.participantIds(gameId)).sort()).toEqual([org.id, p1.id, p2.id, outsider.id].sort());
    expect(await a.group.isMember(outsider.id, groupId)).toBe(true);
    expect(await a.group.isOrganizer(p1.id, groupId)).toBe(false);
    expect(await a.game.isParticipant(p1.id, randomUUID())).toBe(false);
  });
});
