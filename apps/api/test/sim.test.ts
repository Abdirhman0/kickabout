import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Queue } from "bullmq";
import { QUEUES } from "@pw/contracts";
import { orm, simClips, simMoments, simSources } from "@pw/db";
import { storage } from "@pw/runtime";
import { client, createHarness, registerUser, type Harness } from "./harness.ts";

const { eq } = orm;

let h: Harness;
let queue: Queue;
let sourceId: string;
let momentIds: string[] = [];

beforeAll(async () => {
  // A db index in REDIS_URL (e.g. redis://localhost:6379/3 from a workstream .env) wins over the harness'
  // `redisDb` option in ioredis, which would point this file at the dev db (where a live sim-worker consumes
  // the queue and flushdb wipes dev streams). Strip it so the harness really uses db 24.
  if (process.env.REDIS_URL) process.env.REDIS_URL = process.env.REDIS_URL.replace(/\/\d+$/, "");
  h = await createHarness({ redisDb: 24 });
  queue = new Queue(QUEUES.sim, { connection: h.redis });
  await queue.obliterate({ force: true });
  const [src] = await h.db
    .insert(simSources)
    .values({
      provider: "metrica",
      providerMatchId: "sample-game-test",
      title: "Metrica Sample Game T",
      homeName: "Home",
      awayName: "Away",
      fps: 25,
      hasEvents: true,
      licenseNote: "test",
    })
    .returning();
  sourceId = src!.id;
  await h.db.insert(simSources).values({
    provider: "statsbomb",
    providerMatchId: "1",
    title: "A 1-0 B",
    homeName: "A",
    awayName: "B",
    matchDate: "2022-12-18",
    fps: 1,
    hasEvents: true,
    licenseNote: "sb",
  });
  const ms = await h.db
    .insert(simMoments)
    .values([
      {
        sourceId,
        kind: "goal",
        period: 1,
        tStartMs: 10_000,
        tEndMs: 26_000,
        label: "1' Player 9",
        teamSide: "home",
        sort: 0,
      },
      {
        sourceId,
        kind: "shot",
        period: 2,
        tStartMs: 90_000,
        tEndMs: 106_000,
        label: "50' Player 4",
        teamSide: "away",
        sort: 1,
      },
      {
        sourceId,
        kind: "shot",
        period: 2,
        tStartMs: 190_000,
        tEndMs: 206_000,
        label: "52' Player 5",
        teamSide: "away",
        sort: 2,
      },
    ])
    .returning({ id: simMoments.id });
  momentIds = ms.map((m) => m.id);
});

afterAll(async () => {
  await queue?.obliterate({ force: true }).catch(() => undefined);
  await queue?.close();
  await h?.close();
});

describe("sim routes", () => {
  it("lists sources with moment counts and filters by provider", async () => {
    const c = client(h.app);
    const all = await c.get("/api/sim/sources");
    expect(all.statusCode).toBe(200);
    const list = all.json() as { provider: string; momentCount: number; matchDate: string | null }[];
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.provider === "metrica")?.momentCount).toBe(3);
    expect(list.find((s) => s.provider === "statsbomb")).toMatchObject({
      momentCount: 0,
      matchDate: "2022-12-18",
    });
    const only = (await c.get("/api/sim/sources?provider=statsbomb")).json() as unknown[];
    expect(only).toHaveLength(1);
    expect((await c.get("/api/sim/sources?provider=nope")).json().error.code).toBe("VALIDATION");
  });

  it("lists a source's moments in sort order; flat catalog filters by kind", async () => {
    const c = client(h.app);
    const r = await c.get(`/api/sim/sources/${sourceId}/moments`);
    expect(r.statusCode).toBe(200);
    const ms = r.json() as { id: string; kind: string; label: string; provider: string; clip: unknown }[];
    expect(ms.map((m) => m.label)).toEqual(["1' Player 9", "50' Player 4", "52' Player 5"]);
    expect(ms[0]).toMatchObject({ kind: "goal", provider: "metrica", clip: null });
    const goals = (await c.get("/api/sim/moments?kind=goal")).json() as unknown[];
    expect(goals).toHaveLength(1);
    expect((await c.get("/api/sim/sources/00000000-0000-0000-0000-000000000000/moments")).statusCode).toBe(
      404,
    );
    expect((await c.get("/api/sim/sources/not-a-uuid/moments")).statusCode).toBe(400);
  });

  it("build is idempotent: one clip row, one queued job, requester recorded", async () => {
    const { c, me } = await registerUser(h.app);
    const id = momentIds[0]!;
    const r1 = await c.post(`/api/sim/moments/${id}/build`);
    expect(r1.statusCode).toBe(200);
    const b1 = r1.json() as { clipId: string; status: string };
    expect(b1.status).toBe("queued");
    const r2 = await c.post(`/api/sim/moments/${id}/build`);
    expect(r2.json()).toEqual(b1);

    const rows = await h.db.select().from(simClips).where(eq(simClips.momentId, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestedBy).toBe(me.id);
    const job = await queue.getJob(b1.clipId);
    expect(job?.data).toEqual({ momentId: id });
    expect(await queue.getJobCounts("waiting")).toMatchObject({ waiting: 1 });

    const clip = await c.get(`/api/sim/clips/${b1.clipId}`);
    expect(clip.json()).toMatchObject({ id: b1.clipId, momentId: id, status: "queued", url: null });

    const listed = (await c.get(`/api/sim/sources/${sourceId}/moments`)).json() as {
      id: string;
      clip: unknown;
    }[];
    expect(listed.find((m) => m.id === id)?.clip).toEqual({ id: b1.clipId, status: "queued" });
  });

  it("ready clip: build returns it without a job; GET presigns a 10 min URL", async () => {
    const c = client(h.app); // anonymous builds are allowed (no requester → polling only)
    const id = momentIds[1]!;
    const key = `sim/clips/${id}.json.gz`;
    await storage.put(key, Buffer.from("{}"), "application/json");
    const [row] = await h.db
      .insert(simClips)
      .values({ momentId: id, status: "ready", objectKey: key, frameCount: 476 })
      .returning();
    const before = await queue.count();
    const t = performance.now();
    const r = await c.post(`/api/sim/moments/${id}/build`);
    const ms = performance.now() - t;
    expect(r.json()).toEqual({ clipId: row!.id, status: "ready" });
    expect(ms).toBeLessThan(1000);
    expect(await queue.count()).toBe(before);
    const g = (await c.get(`/api/sim/clips/${row!.id}`)).json() as {
      status: string;
      url: string;
      frameCount: number;
    };
    expect(g.status).toBe("ready");
    expect(g.frameCount).toBe(476);
    expect(g.url).toContain(key);
    expect(new URL(g.url).searchParams.get("X-Amz-Expires")).toBe("600");
    const fetched = await fetch(g.url);
    expect(fetched.status).toBe(200);
  });

  it("failed clip is re-queued on build", async () => {
    const { c } = await registerUser(h.app);
    const id = momentIds[2]!;
    const [row] = await h.db
      .insert(simClips)
      .values({ momentId: id, status: "failed", error: "boom" })
      .returning();
    const r = await c.post(`/api/sim/moments/${id}/build`);
    expect(r.json()).toEqual({ clipId: row!.id, status: "queued" });
    const [after] = await h.db.select().from(simClips).where(eq(simClips.id, row!.id));
    expect(after).toMatchObject({ status: "queued", error: null });
    expect(await queue.getJob(row!.id)).toBeTruthy();
  });

  it("404s for unknown moment / clip", async () => {
    const c = client(h.app);
    const z = "00000000-0000-0000-0000-000000000000";
    expect((await c.post(`/api/sim/moments/${z}/build`)).statusCode).toBe(404);
    expect((await c.get(`/api/sim/clips/${z}`)).json().error.code).toBe("NOT_FOUND");
  });
});
