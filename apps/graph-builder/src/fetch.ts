// Stage 1: download raw Wikidata results into the on-disk cache (never re-downloads cached files).
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { COUNTRY_QID_ALIASES, ISO_OVERRIDES, PRIORITY, SUPPLEMENTARY_COUNTRIES } from "./countries.ts";
import { type Row, SparqlClient, dataDir, loadQuery, queryBatched, readCache, writeCache } from "./sparql.ts";

export const CLUB_BATCH = 40;
export const PLAYER_BATCH = 250;
export const VENUE_BATCH = 200;

type Log = (msg: string, extra?: Record<string, unknown>) => void;

export interface FifaCountry {
  qid: string;
  iso2: string;
  name: string;
  coord?: string;
}

async function cached(type: string, key: string, run: () => Promise<Row[]>, log: Log): Promise<Row[]> {
  const hit = readCache(type, key);
  if (hit) return hit.rows;
  const t0 = Date.now();
  const rows = await run();
  writeCache(type, key, rows);
  log("fetched", { type, key, rows: rows.length, ms: Date.now() - t0 });
  return rows;
}

/** Distinct FIFA countries (one row per country, iso2 resolved). */
export function fifaCountries(rows: Row[]): FifaCountry[] {
  const out = new Map<string, FifaCountry>();
  for (const r of [...rows, ...SUPPLEMENTARY_COUNTRIES]) {
    const qid = r.country!;
    const iso2 = (r.iso2 ?? ISO_OVERRIDES[qid] ?? COUNTRY_QID_ALIASES[qid])?.toUpperCase();
    if (!iso2 || iso2.length !== 2) continue;
    const prev = out.get(iso2);
    // prefer the item that carries the ISO code itself (UK over England etc.)
    if (prev && !r.iso2) continue;
    out.set(iso2, { qid, iso2, name: r.label ?? iso2, coord: r.coord ?? prev?.coord });
  }
  return [...out.values()].sort((a, b) => a.iso2.localeCompare(b.iso2));
}

export function orderCountries(all: FifaCountry[], only?: string[], limit?: number): FifaCountry[] {
  const byIso = new Map(all.map((c) => [c.iso2, c]));
  let ordered: FifaCountry[];
  if (only?.length) ordered = only.map((i) => byIso.get(i.toUpperCase())).filter((c): c is FifaCountry => !!c);
  else {
    const head = PRIORITY.map((i) => byIso.get(i)).filter((c): c is FifaCountry => !!c);
    const rest = all.filter((c) => !PRIORITY.includes(c.iso2));
    ordered = [...head, ...rest];
  }
  return limit ? ordered.slice(0, limit) : ordered;
}

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

const vals = (qids: string[]) => qids.map((q) => `wd:${q}`).join(" ");

/** QIDs of players whose details are already cached (any players/*.json). */
function cachedPlayerIds(): Set<string> {
  const dir = join(dataDir(), "wikidata", "players");
  const seen = new Set<string>();
  if (!existsSync(dir)) return seen;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const c = readCache("players", f.slice(0, -5));
    for (const r of c?.rows ?? []) if (r.player) seen.add(r.player);
    // batches also record ids that returned no attribute rows
    for (const r of c?.rows ?? []) if (r._requested) for (const q of r._requested.split(" ")) seen.add(q);
  }
  return seen;
}

export async function fetchGlobal(client: SparqlClient, log: Log): Promise<{ countries: FifaCountry[]; leagues: Row[] }> {
  const countryRows = await cached("countries", "all", () => client.query(loadQuery("countries")), log);
  const leagues = await cached("leagues", "all", () => client.query(loadQuery("leagues")), log);
  return { countries: fifaCountries(countryRows), leagues };
}

/** Fetches clubs, venues, coaches, careers and player details for one country. Returns counts. */
export async function fetchCountry(client: SparqlClient, c: FifaCountry, log: Log, seenPlayers: Set<string>) {
  const clubs = await cached("clubs", c.iso2, () => client.query(loadQuery("clubs", { COUNTRY: c.qid })), log);
  const clubIds = [...new Set(clubs.map((r) => r.club!))].sort();
  // "men's association football team" items (FC Barcelona, Chelsea …) come from a second query; they get their own
  // batch series (keys <ISO2>-m<nnn>) so the already-cached batches of clubs.rq stay valid.
  const mens = await cached("clubs-mens", c.iso2, () => client.query(loadQuery("clubs-mens", { COUNTRY: c.qid })), log);
  const known = new Set(clubIds);
  const mensIds = [...new Set(mens.map((r) => r.club!))].filter((q) => !known.has(q)).sort();
  const byClubBatch = async (type: string, query: string, batchSize: number) => {
    const out: Row[] = [];
    for (const [series, ids] of [["", clubIds], ["m", mensIds]] as const) {
      const bs = chunk(ids, batchSize);
      for (let i = 0; i < bs.length; i++) {
        const key = `${c.iso2}-${series}${String(i).padStart(3, "0")}`;
        const rows = await cached(
          type,
          key,
          () => queryBatched(client, bs[i]!, (b) => loadQuery(query, { CLUBS: vals(b) }), (q) => log("batch item skipped after timeouts", { type, club: q })),
          log,
        );
        out.push(...rows);
      }
    }
    return out;
  };
  await byClubBatch("venues", "venues", VENUE_BATCH);
  await byClubBatch("coaches", "coaches", VENUE_BATCH);
  const careerRows = await byClubBatch("careers", "careers", CLUB_BATCH);

  // player details: only players not cached yet (anywhere)
  const fresh = [...new Set(careerRows.map((r) => r.player!))].filter((q) => !seenPlayers.has(q)).sort();
  const pBatches = chunk(fresh, PLAYER_BATCH);
  for (let i = 0; i < pBatches.length; i++) {
    const batch = pBatches[i]!;
    // content-addressed key: a re-run with a different player set never reuses a mismatching file
    const key = `${c.iso2}-${createHash("sha1").update(batch.join(" ")).digest("hex").slice(0, 10)}`;
    await cached(
      "players",
      key,
      async () => {
        const r = await queryBatched(client, batch, (b) => loadQuery("players", { PLAYERS: vals(b) }));
        r.push({ _requested: batch.join(" ") });
        return r;
      },
      log,
    );
    for (const q of batch) seenPlayers.add(q);
  }
  return { clubs: clubIds.length + mensIds.length, careerRows: careerRows.length, newPlayers: fresh.length };
}

export async function fetchAll(opts: { only?: string[]; limit?: number; log: Log }) {
  const client = new SparqlClient({ log: opts.log });
  const { countries } = await fetchGlobal(client, opts.log);
  const selected = orderCountries(countries, opts.only, opts.limit);
  opts.log("countries selected", { n: selected.length, dataDir: dataDir() });
  const seen = cachedPlayerIds();
  const done: string[] = [];
  let pending = selected;
  // second pass retries countries that failed (e.g. persistent 429s); cached batches are not re-fetched
  for (let pass = 1; pass <= 2 && pending.length; pass++) {
    const failed: FifaCountry[] = [];
    for (const c of pending) {
      try {
        const r = await fetchCountry(client, c, opts.log, seen);
        done.push(c.iso2);
        opts.log("country done", { iso2: c.iso2, ...r, progress: `${done.length}/${selected.length}`, queries: client.stats.queries });
      } catch (e) {
        failed.push(c);
        opts.log("country failed", { iso2: c.iso2, pass, error: (e as Error).message });
      }
    }
    pending = failed;
  }
  return { done, failed: pending.map((c) => c.iso2), stats: client.stats };
}
