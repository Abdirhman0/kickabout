import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, createHarness, registerUser, type Harness } from "./harness.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 13, rateLimit: true });
});
afterAll(() => h?.close());

describe("auth", () => {
  it("health endpoints", async () => {
    expect((await h.app.inject("/healthz")).statusCode).toBe(200);
    const r = await h.app.inject("/readyz");
    expect(r.statusCode).toBe(200);
    expect(r.json().checks).toEqual({ postgres: "ok", redis: "ok" });
  });

  it("register → me → logout → login", async () => {
    const c = client(h.app);
    const email = "ada@test.local";
    const reg = await c.post("/api/auth/register", { email, password: "password123", displayName: "Ada", locale: "ar", consent: true });
    expect(reg.statusCode).toBe(201);
    expect(reg.json()).toMatchObject({ email, locale: "ar", role: "player" });
    expect(c.cookie).toMatch(/^pw_session=/);
    expect(reg.headers["set-cookie"]).toMatch(/HttpOnly/);
    expect(reg.headers["set-cookie"]).toMatch(/SameSite=Lax/);

    expect((await c.get("/api/me")).json().displayName).toBe("Ada");
    expect((await c.post("/api/auth/logout")).statusCode).toBe(204);
    expect((await c.get("/api/me")).statusCode).toBe(401);

    const bad = await c.post("/api/auth/login", { email, password: "wrong-password" });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe("INVALID_CREDENTIALS");
    const ok = await c.post("/api/auth/login", { email: "ADA@test.local", password: "password123" });
    expect(ok.statusCode).toBe(200);
    expect((await c.get("/api/me")).statusCode).toBe(200);
  });

  it("rejects duplicate email and missing consent", async () => {
    const c = client(h.app);
    const r1 = await c.post("/api/auth/register", { email: "ada@test.local", password: "password123", displayName: "Ada2", consent: true });
    expect(r1.json().error.code).toBe("EMAIL_TAKEN");
    const r2 = await c.post("/api/auth/register", { email: "new@test.local", password: "password123", displayName: "New" });
    expect(r2.json().error.code).toBe("CONSENT_REQUIRED");
    const r3 = await c.post("/api/auth/register", { email: "nope", password: "1", displayName: "N", consent: true });
    expect(r3.statusCode).toBe(400);
    expect(r3.json().error.code).toBe("VALIDATION");
  });

  it("patches profile with rounded home area", async () => {
    const { c } = await registerUser(h.app);
    const r = await c.patch("/api/me", { home: { lat: 29.33912, lng: 48.07654 }, homeLabel: "Salmiya", prefs: { globe: false, replayNotifications: true } });
    expect(r.statusCode).toBe(200);
    expect(r.json().home).toEqual({ lat: 29.339, lng: 48.077 });
    expect(r.json().prefs).toMatchObject({ globe: false, replayNotifications: true });
  });

  it("exports and deletes account", async () => {
    const { c } = await registerUser(h.app);
    const exp = await c.get("/api/me/export");
    expect(exp.statusCode).toBe(200);
    expect(exp.json().profile.passwordHash).toBeUndefined();
    expect((await c.del("/api/me")).statusCode).toBe(204);
    expect((await c.get("/api/me")).statusCode).toBe(401);
  });

  it("rate-limits auth to 10/min/IP", async () => {
    const c = client(h.app);
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await c.post("/auth/login", { email: "x@test.local", password: "whatever1" })).statusCode);
    expect(codes.filter((s) => s === 429).length).toBeGreaterThan(0);
  });

  it("uses the error envelope for unknown routes", async () => {
    const r = await h.app.inject("/api/nope");
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });
});
