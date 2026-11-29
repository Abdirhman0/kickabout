import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "@pw/db/testing";
import { createRedis } from "@pw/runtime";
import { EVENT_TYPES, STREAMS, type SearchDoc } from "@pw/contracts";
import type { Redis } from "ioredis";
import { derivedAliases, nameKeyFor } from "../src/docs.ts";
import { toSearchType } from "../src/indexer.ts";
import { ensureIndex, indexSettings, loadSynonyms, meiliClient } from "../src/meili.ts";
import { ensureGroups, startConsumers } from "../src/consumers.ts";

describe("index definition (§13)", () => {
  it("ranking rules, searchable attributes, synonyms", () => {
    const s = indexSettings({ gs: ["galatasaray"] });
    expect(s.rankingRules).toEqual(["words", "typo", "proximity", "attribute", "isLive:desc", "notability:desc", "exactness", "sort"]);
    expect(s.searchableAttributes).toEqual(["nameKey", "name", "aliases", "teamName", "leagueName"]);
    expect(s.filterableAttributes).toContain("type");
    expect(s.filterableAttributes).toContain("_geo");
    expect(s.typoTolerance?.enabled).toBe(true);
    const syn = loadSynonyms();
    expect(syn.gs).toEqual(["galatasaray"]);
    expect(syn["man utd"]).toEqual(["manchester united"]);
    expect(syn.barca).toEqual(["barcelona"]);
  });
  it("derived aliases and event type mapping", () => {
    expect(derivedAliases("Galatasaray S.K.", ["GS"])).toEqual(["Galatasaray SK", "GS"]);
    // Wikidata label with a Greek capital alpha (U+0391) gets a Latin alias; pure Greek/Cyrillic names do not
    expect(derivedAliases("Αrda Güler")).toEqual(["Arda Güler"]);
    expect(derivedAliases("Αλέξης Τσίπρας")).toEqual([]);
    expect(toSearchType("club")).toBe("team");
    expect(toSearchType("amTeam")).toBe("am_team");
    expect(toSearchType("sim_moment")).toBe("moment");
    expect(toSearchType("nope")).toBeNull();
    expect(nameKeyFor("team", "FC Barcelona")).toBe("barcelona");
    expect(nameKeyFor("team", "Galatasaray S.K.")).toBe("galatasaray");
    expect(nameKeyFor("player", "Lionel Messi")).toBe("messi lionel");
    expect(nameKeyFor("player", "Pelé")).toBe("pele");
  });
});

describe("consumers (ev:play / ev:entity)", () => {
  const INDEX = `graph_test_${randomBytes(3).toString("hex")}_entities`;
  let t: TestDb;
  let redis: Redis;
  let stop: () => Promise<void>;
  const client = meiliClient();

  beforeAll(async () => {
    t = await createTestDb("pwidx");
    redis = createRedis(process.env.REDIS_URL ?? "redis://localhost:6379", { db: 21 });
    await redis.flushdb();
    await ensureIndex(client, INDEX);
    // groups must exist before the first XADD, otherwise "$" skips the test events
    await ensureGroups(redis, [STREAMS.entity, STREAMS.fixture, STREAMS.play]);
    stop = startConsumers(t.sql, client, redis, () => {}, { uid: INDEX, blockMs: 200 });
    await new Promise((r) => setTimeout(r, 300));
  });
  afterAll(async () => {
    await stop?.();
    redis?.disconnect();
    await client.deleteIndexIfExists(INDEX).catch(() => undefined);
    await t?.drop();
  });

  const env = (type: string, payload: unknown, entityId = "x") =>
    JSON.stringify({ id: randomBytes(8).toString("hex"), type, occurredAt: new Date().toISOString(), source: "live", entityId, seq: 0, payload });
  const waitDoc = async (uid: string, present = true) => {
    for (let i = 0; i < 200; i++) {
      const d = await client.index(INDEX).getDocument<SearchDoc>(uid).catch(() => null);
      if (!!d === present) return d;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`timeout waiting for ${uid} present=${present}`);
  };

  it("indexes amateur teams + pitches from ev:play with _geo; deletes soft-deleted teams", async () => {
    const [team] = await t.sql`insert into am_teams (name, short_code, crest_seed, home_geom, home_label, invite_code)
      values ('Salmiya Night Owls', 'SNO', 7, 'SRID=4326;POINT(48.07 29.33)'::geography, 'Salmiya', 'ABCDEFGH') returning id`;
    const [pitch] = await t.sql`insert into pitches (name, geom, area_label, timezone, currency)
      values ('Harbour Five', 'SRID=4326;POINT(47.98 29.37)'::geography, 'Sharq', 'Asia/Kuwait', 'KWD') returning id`;
    await redis.xadd(STREAMS.play, "*", "envelope", env(EVENT_TYPES.playChanged, { kind: "team.created", userIds: [], teamIds: [team!.id], pitchId: pitch!.id }));
    const d = await waitDoc(`am_team_${team!.id}`);
    expect(d).toMatchObject({ type: "am_team", name: "Salmiya Night Owls", _geo: { lat: 29.33, lng: 48.07 } });
    expect(await waitDoc(`pitch_${pitch!.id}`)).toMatchObject({ type: "pitch", subtitle: "Sharq" });
    await t.sql`update am_teams set deleted_at = now() where id = ${team!.id}`;
    await redis.xadd(STREAMS.play, "*", "envelope", env(EVENT_TYPES.playChanged, { kind: "team.deleted", userIds: [], teamIds: [team!.id] }));
    await waitDoc(`am_team_${team!.id}`, false);
  });

  it("ev:entity upserts and deletes moments", async () => {
    const [src] = await t.sql`insert into sim_sources (provider, provider_match_id, title, home_name, away_name, fps, license_note)
      values ('metrica', 'g1', 'Sample Game 1', 'Home FC', 'Away FC', 25, 'test') returning id`;
    const [m] = await t.sql`insert into sim_moments (source_id, kind, period, t_start_ms, t_end_ms, label) values (${src!.id}, 'goal', 1, 0, 1000, 'Header goal 23''') returning id`;
    await redis.xadd(STREAMS.entity, "*", "envelope", env(EVENT_TYPES.entityUpserted, { type: "moment", id: m!.id }, m!.id));
    expect(await waitDoc(`moment_${m!.id}`)).toMatchObject({ name: "Header goal 23'", subtitle: "Sample Game 1" });
    await redis.xadd(STREAMS.entity, "*", "envelope", env(EVENT_TYPES.entityDeleted, { type: "moment", id: m!.id }, m!.id));
    await waitDoc(`moment_${m!.id}`, false);
  });
});
