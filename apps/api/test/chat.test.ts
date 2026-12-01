// Game & group chat: who reads/posts, length + rate limits, delete rights, reports → admin queue, realtime event and
// the batched "new messages" notification.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { AdminReportDTO, ChatMessageDTO, ChatPage, NotificationsPage } from "@pw/contracts";
import { gamePlayers, outbox } from "@pw/db";
import { createHarness, type Harness } from "./harness.ts";
import { BEACH, hoursFromNow, quickGame, registerUser, setRole, type U } from "./people.ts";
import { notifyChatMessages } from "../src/modules/chat/routes.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 10 });
});
afterAll(async () => {
  await h?.close();
});

const read = async (u: U, kind: string, id: string, q = "") => (await u.c.get(`/api/chats/${kind}/${id}/messages${q}`));
const say = (u: U, kind: string, id: string, body: string) => u.c.post(`/api/chats/${kind}/${id}/messages`, { body });
const chatNotes = async (u: U) => ((await u.c.get("/api/notifications")).json() as NotificationsPage).items.filter((n) => n.kind === "chat.messages");

describe("game chat", () => {
  it("players (in + waitlist) and organizers read and post; others get 404", async () => {
    const org = await registerUser(h.app);
    const a = await registerUser(h.app);
    const w = await registerUser(h.app);
    const stranger = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(5), players: [a], organizer: org });
    await h.db.insert(gamePlayers).values({ gameId: g, userId: w.me.id, status: "waitlist" });

    expect((await h.app.inject({ method: "GET", url: `/api/chats/game/${g}/messages` })).statusCode).toBe(401);
    expect((await read(stranger, "game", g)).statusCode).toBe(404);
    expect((await say(stranger, "game", g, "hi")).statusCode).toBe(404);

    const sent = await say(a, "game", g, "  Who brings the ball?  ");
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({ body: "Who brings the ball?", mine: true, canDelete: true, deleted: false });
    expect((await say(w, "game", g, "Me!")).statusCode).toBe(201);
    expect((await say(org, "game", g, "Kick-off 8pm sharp")).statusCode).toBe(201);

    const page = (await read(w, "game", g)).json() as ChatPage;
    expect(page.items.map((m) => m.body)).toEqual(["Who brings the ball?", "Me!", "Kick-off 8pm sharp"]);
    expect(page).toMatchObject({ canPost: true, canModerate: false });
    // after reading, nothing is unread any more
    expect(((await read(w, "game", g)).json() as ChatPage).unread).toBe(0);
    expect(((await read(org, "game", g)).json() as ChatPage).canModerate).toBe(true);
    // polling: only newer messages
    const after = page.items[1]!.createdAt;
    expect(((await read(a, "game", g, `?after=${encodeURIComponent(after)}`)).json() as ChatPage).items.map((m) => m.body)).toEqual(["Kick-off 8pm sharp"]);
  });

  it("validates length (1..1000) and rate-limits floods", async () => {
    const a = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(5), players: [a] });
    expect((await say(a, "game", g, "   ")).statusCode).toBe(400);
    expect((await say(a, "game", g, "x".repeat(1001))).statusCode).toBe(400);
    expect((await say(a, "game", g, "x".repeat(1000))).statusCode).toBe(201);
    let last = 0;
    for (let i = 0; i < 25; i++) last = (await say(a, "game", g, `msg ${i}`)).statusCode;
    expect(last).toBe(429);
  });

  it("authors delete their own; organizers/coaches/admins delete anyone's; players cannot", async () => {
    const org = await registerUser(h.app);
    await org.c.patch("/api/me", { home: BEACH, homeLabel: "Salmiya" });
    const group = (await org.c.post("/api/groups", { name: "Chat FC" })).json() as { id: string };
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    await org.c.post(`/api/groups/${group.id}/members`, { userId: a.me.id });
    await org.c.post(`/api/groups/${group.id}/members`, { userId: b.me.id });
    const m1 = (await say(a, "group", group.id, "first")).json() as ChatMessageDTO;
    const m2 = (await say(a, "group", group.id, "second")).json() as ChatMessageDTO;
    const m3 = (await say(b, "group", group.id, "third")).json() as ChatMessageDTO;
    expect((await b.c.del(`/api/chats/group/${group.id}/messages/${m1.id}`)).statusCode).toBe(403);
    expect((await a.c.del(`/api/chats/group/${group.id}/messages/${m1.id}`)).statusCode).toBe(200);
    expect((await org.c.del(`/api/chats/group/${group.id}/messages/${m2.id}`)).statusCode).toBe(200);
    const adm = await registerUser(h.app);
    await setRole(h, adm.me.id, "admin");
    expect((await adm.c.del(`/api/chats/group/${group.id}/messages/${m3.id}`)).statusCode).toBe(200);
    const page = (await read(b, "group", group.id)).json() as ChatPage;
    expect(page.items.every((m) => m.deleted && m.body === "" && !m.canDelete)).toBe(true);
  });

  it("reported messages reach the admin queue; admins hide them for everyone", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(5), players: [a, b] });
    const m = (await say(a, "game", g, "rude words")).json() as ChatMessageDTO;
    expect((await b.c.post("/api/reports", { targetType: "message", targetId: m.id, reason: "Insulting" })).statusCode).toBe(201);
    const adm = await registerUser(h.app);
    await setRole(h, adm.me.id, "admin");
    const reports = (await adm.c.get("/api/admin/reports")).json() as AdminReportDTO[];
    const r = reports.find((x) => x.targetId === m.id)!;
    expect(r.target).toMatchObject({ contentType: "message", label: "rude words", exists: true, hidden: false, path: `/play/games/${g}` });
    expect((await adm.c.post(`/api/admin/content/message/${m.id}/hide`, { hidden: true })).statusCode).toBe(200);
    expect(((await read(b, "game", g)).json() as ChatPage).items.map((x) => x.id)).not.toContain(m.id);
  });

  it("each new message goes to the readers' realtime rooms", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(5), players: [a, b] });
    await say(a, "game", g, "ping");
    const rows = await h.db.select().from(outbox).where(eq(outbox.channel, `rt:user:${b.me.id}`));
    expect(rows.some((r) => (r.envelope as { type: string; payload: { id: string } }).type === "chat.message" && (r.envelope as { payload: { id: string } }).payload.id === g)).toBe(true);
  });
});

describe("batched chat notifications", () => {
  it("one notification per unread streak, after the burst settles; again only after reading; prefs respected", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const c = await registerUser(h.app);
    await c.c.patch("/api/me", { prefs: { chat: false } });
    const g = await quickGame(h, { startsAt: hoursFromNow(5), players: [a, b, c], title: "Night five" });
    for (const s of ["one", "two", "three"]) await say(a, "game", g, s);

    // too fresh: nothing yet
    await notifyChatMessages(h.deps, new Date());
    expect(await chatNotes(b)).toHaveLength(0);

    const later = new Date(Date.now() + 2 * 60_000);
    await notifyChatMessages(h.deps, later);
    const notes = await chatNotes(b);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.vars).toMatchObject({ room: "Night five", count: 3 });
    expect(await chatNotes(a)).toHaveLength(0); // own messages
    expect(await chatNotes(c)).toHaveLength(0); // switched off

    // more messages, not read yet → no second notification
    await say(a, "game", g, "four");
    await notifyChatMessages(h.deps, new Date(Date.now() + 4 * 60_000));
    expect(await chatNotes(b)).toHaveLength(1);

    // b opens the chat, then new messages → notified again
    await read(b, "game", g);
    await say(a, "game", g, "five");
    await notifyChatMessages(h.deps, new Date(Date.now() + 6 * 60_000));
    const again = await chatNotes(b);
    expect(again).toHaveLength(2);
    expect(again[0]!.vars.count).toBe(1);
  });
});
