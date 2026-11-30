// Captures recorded JSON from the key-less sources into test/fixtures/open/<date>/ (trimmed; used by tests, no network there).
// Usage: pnpm --filter @pw/providers capture:open [YYYY-MM-DD] [--summaries=<slug>:<eventId>,...] [--tag=<suffix>]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_COMPETITIONS } from "../src/open/competitions.ts";
import { OpenClient } from "../src/open/client.ts";

const args = process.argv.slice(2);
const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? new Date().toISOString().slice(0, 10);
const summaries = (args.find((a) => a.startsWith("--summaries="))?.slice(12) ?? "").split(",").filter(Boolean);
const tag = args.find((a) => a.startsWith("--tag="))?.slice(6) ?? "";
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",") ?? null;
const out = join(import.meta.dirname, "..", "test", "fixtures", "open", date);
mkdirSync(out, { recursive: true });

const DROP = new Set([
  "links", "geoBroadcasts", "broadcasts", "broadcast", "headlines", "odds", "notes", "records", "leaders", "jerseyImages", "news", "videos",
  "commentary", "article", "pickcenter", "standings", "lastFiveGames", "meta", "format", "media", "linksv4", "guid", "uid", "calendar",
  "playByPlayAthletes", "hasOdds", "wallclockAvailable", "stats", "plays", "groups", "linescores", "images", "uniform", "logos",
]);
/** Removes presentation-only keys but keeps the shape the parsers read (team.logo kept; `logos` only kept for leagues). */
function trim(v: unknown, parentKey = ""): unknown {
  if (Array.isArray(v)) return v.map((x) => trim(x, parentKey));
  if (!v || typeof v !== "object") return v;
  const o: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (DROP.has(k) && !(k === "logos" && (parentKey === "leagues" || parentKey === "league" || parentKey === "team"))) continue;
    if (k === "statistics" && parentKey === "competitors") continue;
    o[k] = trim(val, k);
  }
  return o;
}

const client = new OpenClient({ minGapMs: { thesportsdb: 6000 } });
let n = 0;
for (const c of DEFAULT_COMPETITIONS) {
  if (only && !only.includes(c.key)) continue;
  try {
    if (c.provider === "espn") {
      const r = await client.get("espn", `/${c.providerId}/scoreboard`, { dates: date.replace(/-/g, "") }, { snapshot: false });
      writeFileSync(join(out, `espn-${c.key}${tag}.json`), JSON.stringify(trim(r.body)));
    } else {
      const r = await client.get("thesportsdb", "/eventsday.php", { d: date, l: c.providerId }, { snapshot: false });
      writeFileSync(join(out, `tsdb-${c.key}${tag}.json`), JSON.stringify(r.body));
    }
    n++;
  } catch (e) {
    console.warn(c.key, String(e));
  }
}
for (const s of summaries) {
  const [slug, id] = s.split(":");
  const r = await client.get("espn", `/${slug}/summary`, { event: id! }, { snapshot: false });
  const body = trim(r.body) as Record<string, unknown>;
  writeFileSync(join(out, `espn-summary-${slug}-${id}${tag}.json`), JSON.stringify(body));
  n++;
}
console.log(`captured ${n} files into ${out}`, client.stats);
