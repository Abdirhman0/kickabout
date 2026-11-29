// Index maintenance: full rebuild (zero-downtime swap) + incremental upserts/deletes driven by events.
import type { IndexSwap, Meilisearch } from "meilisearch";
import { SEARCH_TYPES, type SearchDoc, type SearchType } from "@pw/contracts";
import { BUILDERS, type Sql, countryUuid, playerDocs, uidOf } from "./docs.ts";
import { ensureIndex, indexName, indexSettings } from "./meili.ts";

type Log = (msg: string, extra?: Record<string, unknown>) => void;

async function addAll(client: Meilisearch, uid: string, docs: SearchDoc[]) {
  for (let i = 0; i < docs.length; i += 10_000) await client.index(uid).addDocuments(docs.slice(i, i + 10_000)).waitTask({ timeout: 600_000 });
}

/** Reads every indexable table, fills `<uid>_tmp`, then swaps it with the live index (no empty-index window). */
export async function rebuild(sql: Sql, client: Meilisearch, opts: { uid?: string; log?: Log } = {}) {
  const uid = opts.uid ?? indexName();
  const tmp = `${uid}_tmp`;
  const t0 = Date.now();
  await client.deleteIndexIfExists(tmp);
  await ensureIndex(client, uid); // the swap target must exist
  await ensureIndex(client, tmp, indexSettings());
  const counts: Record<string, number> = {};
  for (const type of SEARCH_TYPES) {
    if (type === "player") {
      let n = 0;
      // one batch at a time: enqueuing all batches lets Meilisearch auto-batch them into one huge indexing
      // job, which OOM-killed the 2 GB Docker VM (and Postgres/MinIO with it) at ~217 k players
      await playerDocs(sql, undefined, async (docs) => {
        n += docs.length;
        await client.index(tmp).addDocuments(docs).waitTask({ timeout: 600_000 });
      });
      counts[type] = n;
      continue;
    }
    const docs = await BUILDERS[type](sql);
    await addAll(client, tmp, docs);
    counts[type] = docs.length;
  }
  // Meilisearch 1.15 rejects the client-side `rename` field (added in later servers), so it is omitted
  await client.swapIndexes([{ indexes: [uid, tmp] } as unknown as IndexSwap]).waitTask({ timeout: 120_000 });
  await client.deleteIndexIfExists(tmp);
  opts.log?.("index rebuilt", { uid, counts, ms: Date.now() - t0 });
  return counts;
}

/** Normalises event entity types ("club" → team, "amTeam" → am_team …). */
export function toSearchType(t: string): SearchType | null {
  const m: Record<string, SearchType> = { club: "team", team: "team", player: "player", coach: "coach", league: "league", country: "country",
    fixture: "fixture", moment: "moment", sim_moment: "moment", pitch: "pitch", am_team: "am_team", amTeam: "am_team" };
  return m[t] ?? null;
}

/** Rebuilds one document from Postgres; deletes it when the row no longer qualifies (deleted, not live …). */
export async function syncEntity(sql: Sql, client: Meilisearch, type: SearchType, id: string, uid = indexName()) {
  const dbId = type === "country" ? await countryUuid(sql, id) : id;
  if (!dbId) return { upserted: 0, deleted: 0 };
  const docs = await BUILDERS[type](sql, dbId);
  if (docs.length) {
    await client.index(uid).addDocuments(docs).waitTask({ timeout: 120_000 });
    return { upserted: docs.length, deleted: 0 };
  }
  await client.index(uid).deleteDocument(uidOf(type, dbId)).waitTask({ timeout: 120_000 });
  return { upserted: 0, deleted: 1 };
}

export async function deleteEntity(client: Meilisearch, type: SearchType, id: string, uid = indexName()) {
  await client.index(uid).deleteDocument(uidOf(type, id)).waitTask({ timeout: 120_000 });
}

/** ev:fixture: (re)index the fixture while live, and refresh isLive on both teams (canonical ids). */
export async function syncFixture(sql: Sql, client: Meilisearch, fixtureId: string, uid = indexName()) {
  return syncFixtures(sql, client, [fixtureId], uid);
}

/**
 * Batched ev:fixture sync: every fixture and every (canonical) team they touch is rebuilt from Postgres, then written
 * with ONE addDocuments + ONE deleteDocuments task. Per-document tasks made a 20-fixture replay batch take ~15 s
 * (3 awaited Meilisearch tasks per fixture), so "Live now" lagged the replay by that much.
 * Returns the number of team documents refreshed.
 */
export async function syncFixtures(sql: Sql, client: Meilisearch, fixtureIds: string[], uid = indexName()) {
  const ids = [...new Set(fixtureIds)];
  if (!ids.length) return 0;
  const upserts: SearchDoc[] = [];
  const deletes: string[] = [];
  for (const id of ids) {
    const docs = await BUILDERS.fixture(sql, id);
    if (docs.length) upserts.push(...docs);
    else deletes.push(uidOf("fixture", id));
  }
  const teams = await sql<{ id: string }[]>`
    select distinct coalesce(w.id, t.id) as id from fixtures f
    join teams t on t.id in (f.home_team_id, f.away_team_id)
    left join entity_xref x on x.entity_id = t.id and x.provider = 'wikidata' and x.entity_type = 'team'
    left join teams w on w.wikidata_qid = x.provider_id
    where f.id in ${sql(ids)}`;
  for (const t of teams) {
    const docs = await BUILDERS.team(sql, t.id);
    if (docs.length) upserts.push(...docs);
    else deletes.push(uidOf("team", t.id));
  }
  const index = client.index(uid);
  const tasks = [];
  if (upserts.length) tasks.push(index.addDocuments(upserts).waitTask({ timeout: 120_000 }));
  if (deletes.length) tasks.push(index.deleteDocuments(deletes).waitTask({ timeout: 120_000 }));
  await Promise.all(tasks);
  return teams.length;
}
