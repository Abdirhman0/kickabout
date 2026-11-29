// Meilisearch index definition for the single `entities` index (§13).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Meilisearch, type Settings } from "meilisearch";
import { env, repoRoot } from "@pw/runtime";

export function meiliClient(): Meilisearch {
  return new Meilisearch({ host: env.str("MEILI_URL", "http://localhost:7700"), apiKey: process.env.MEILI_MASTER_KEY || undefined });
}

/** Index uid — configurable so tests use `graph_test_<rand>_entities`. */
export const indexName = (): string => env.str("MEILI_INDEX", "entities");

export function loadSynonyms(path = join(repoRoot(), "data", "seed", "synonyms.json")): Record<string, string[]> {
  try {
    const j = JSON.parse(readFileSync(path, "utf8")) as { synonyms?: Record<string, string[]> };
    return j.synonyms ?? {};
  } catch {
    return {};
  }
}

export function indexSettings(synonyms = loadSynonyms()): Settings {
  return {
    searchableAttributes: ["nameKey", "name", "aliases", "teamName", "leagueName"],
    filterableAttributes: ["type", "countryIso2", "isLive", "_geo"],
    sortableAttributes: ["notability", "_geo"],
    // §13 order; `sort` last so geo-sorting of pitches / amateur teams only breaks ties after relevance
    rankingRules: ["words", "typo", "proximity", "attribute", "isLive:desc", "notability:desc", "exactness", "sort"],
    displayedAttributes: ["uid", "id", "type", "name", "subtitle", "countryIso2", "isLive", "notability", "_geo"],
    typoTolerance: { enabled: true, minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 } },
    synonyms,
    pagination: { maxTotalHits: 200 },
  };
}

/** Creates the index if needed and applies settings (idempotent). */
export async function ensureIndex(client: Meilisearch, uid = indexName(), settings = indexSettings()): Promise<void> {
  try {
    await client.getIndex(uid);
  } catch {
    await client.createIndex(uid, { primaryKey: "uid" }).waitTask({ timeout: 120_000 });
  }
  await client.index(uid).updateSettings(settings).waitTask({ timeout: 120_000 });
}
