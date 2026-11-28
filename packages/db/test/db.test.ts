import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../src/testing.ts";
import {
  countries, fixtures, leagues, pitchFields, pitchReservations, pitches, teams, users, outbox,
} from "../src/schema/index.ts";
import { bumpFixtureSeq, enqueueOutbox, makeEnvelope, publishOutboxBatch } from "../src/outbox.ts";
import { migrateDown, migrateUp } from "../src/migrate.ts";
import { parseWkbPoint } from "../src/types.ts";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb("pwdb");
}, 60_000);
afterAll(async () => {
  await t?.drop();
});

async function makePitchField() {
  const [p] = await t.db
    .insert(pitches)
    .values({ name: "Test Arena", geom: { lng: 47.98, lat: 29.33 }, timezone: "Asia/Kuwait", currency: "KWD", isDemo: true })
    .returning();
  const [f] = await t.db.insert(pitchFields).values({ pitchId: p!.id, name: "A", format: "F7" }).returning();
  return f!;
}

describe("schema", () => {
  it("round-trips geography points", async () => {
    const [c] = await t.db.insert(countries).values({ iso2: "KW", name: "Kuwait", centroid: { lng: 47.48, lat: 29.31 } }).returning();
    expect(c!.centroid).toEqual({ lng: 47.48, lat: 29.31 });
  });

  it("parses EWKB points", () => {
    // SRID=4326;POINT(1 2)
    expect(parseWkbPoint("0101000020E6100000000000000000F03F0000000000000040")).toEqual({ lng: 1, lat: 2 });
  });

  it("rejects overlapping requested/confirmed reservations (exclusion constraint)", async () => {
    const f = await makePitchField();
    const base = { fieldId: f.id, quotedPriceMinor: 12000, currency: "KWD", expiresAt: new Date(Date.now() + 3600e3) };
    await t.db.insert(pitchReservations).values({ ...base, startAt: new Date("2030-01-01T18:00:00Z"), endAt: new Date("2030-01-01T19:00:00Z") });
    await expect(
      t.db.insert(pitchReservations).values({ ...base, startAt: new Date("2030-01-01T18:30:00Z"), endAt: new Date("2030-01-01T19:30:00Z"), status: "confirmed" }),
    ).rejects.toMatchObject({ cause: { code: "23P01" } });
    // adjacent slot ([) range) is fine
    await t.db.insert(pitchReservations).values({ ...base, startAt: new Date("2030-01-01T19:00:00Z"), endAt: new Date("2030-01-01T20:00:00Z") });
    // declined reservations do not block
    await t.db.insert(pitchReservations).values({ ...base, startAt: new Date("2030-01-01T18:00:00Z"), endAt: new Date("2030-01-01T19:00:00Z"), status: "declined" });
  });

  it("enforces unique citext email", async () => {
    await t.db.insert(users).values({ email: "Case@Demo.local", passwordHash: "x", displayName: "A" });
    await expect(t.db.insert(users).values({ email: "case@demo.local", passwordHash: "x", displayName: "B" })).rejects.toBeTruthy();
  });
});

describe("outbox", () => {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { db: 15, lazyConnect: true });
  afterAll(() => redis.quit());

  it("bumps seq and publishes stream + channel", async () => {
    await redis.connect();
    await redis.flushdb();
    const [l] = await t.db.insert(leagues).values({ name: "Test League" }).returning();
    const [h] = await t.db.insert(teams).values({ name: "Home FC", shortName: "HOM" }).returning();
    const [a] = await t.db.insert(teams).values({ name: "Away FC", shortName: "AWY" }).returning();
    const [fx] = await t.db
      .insert(fixtures)
      .values({ leagueId: l!.id, season: 2025, kickoffUtc: new Date(), homeTeamId: h!.id, awayTeamId: a!.id })
      .returning();
    const sub = redis.duplicate();
    const got: string[] = [];
    await sub.subscribe(`rt:fixture:${fx!.id}`);
    sub.on("message", (_c, m) => got.push(m));

    const seqs: number[] = [];
    for (let i = 0; i < 3; i++) {
      await t.db.transaction(async (tx) => {
        const seq = await bumpFixtureSeq(tx, fx!.id);
        seqs.push(seq);
        const env = makeEnvelope({ type: "fixture.updated", source: "live", entityId: fx!.id, seq, payload: { i } });
        await enqueueOutbox(tx, env, [{ stream: "ev:fixture", channel: `rt:fixture:${fx!.id}` }]);
      });
    }
    expect(seqs).toEqual([1, 2, 3]);
    expect(await publishOutboxBatch(t.db, redis)).toBe(3);
    expect(await publishOutboxBatch(t.db, redis)).toBe(0);
    const entries = await redis.xrange("ev:fixture", "-", "+");
    expect(entries.map((e) => JSON.parse(e[1][1]!).seq)).toEqual([1, 2, 3]);
    await new Promise((r) => setTimeout(r, 100));
    expect(got.map((m) => JSON.parse(m).seq)).toEqual([1, 2, 3]);
    const left = await t.db.select().from(outbox).where(isNull(outbox.publishedAt));
    expect(left.length).toBe(0);
    await sub.quit();
  });
});

describe("migrations", () => {
  it("go down and up again on the same database", async () => {
    await migrateDown(t.url);
    await migrateUp(t.url);
    const rows = await t.sql`select count(*)::int as n from information_schema.tables where table_name = 'pitch_reservations'`;
    expect(rows[0]!.n).toBe(1);
  }, 60_000);
});
