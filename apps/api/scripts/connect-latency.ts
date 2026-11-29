// p50/p95 of "How are they connected?" against a database with the full Wikidata load.
//
//   DATABASE_URL=postgres://pw:pw@localhost:5432/pw_v2disc pnpm --filter @pw/api exec tsx scripts/connect-latency.ts [rounds=5] [--http=http://localhost:3700]
//
// In-process mode (default) calls the same `connect()` the route uses (endpoint resolution + search + hydration);
// `--http=<base>` measures the running api end to end instead. Prints every chain once, then latency over all rounds.
import { createDb } from "@pw/db";
import type { ConnectResponse } from "@pw/contracts";
import { connect } from "../src/modules/discover/routes.ts";
import { getGraph } from "../src/modules/discover/store.ts";

/** Famous pairs by Wikidata QID (labels may be vandalised). */
const PAIRS: [string, string, string][] = [
  ["Q615", "Q11571", "Messi ↔ Cristiano Ronaldo"],
  ["Q1354960", "Q108159340", "Salah ↔ Arda Güler"],
  ["Q189892", "Q136986", "Hagi ↔ Icardi"],
  ["Q48892", "Q11954", "Drogba ↔ Mertens"],
  ["Q532893", "Q1354960", "Bader Al-Mutawa (KW) ↔ Salah"],
  ["Q532893", "Q28967995", "Bader Al-Mutawa (KW) ↔ Haaland"],
  ["Q192974", "Q969725", "Hakan Şükür ↔ Harry Kane"],
  ["Q12897", "Q113184832", "Pelé ↔ Kenan Yıldız"],
  ["Q17515", "Q21621995", "Maradona ↔ Mbappé"],
  ["Q10520", "Q46896", "Beckham ↔ Ibrahimović"],
  ["Q83488", "Q66241169", "Özil ↔ Bellingham"],
  ["Q1835", "Q357984", "Zidane ↔ De Bruyne"],
  ["Q266613", "Q39444", "Rooney ↔ Ronaldinho"],
  ["Q45901", "Q142794", "Henry ↔ Neymar"],
];
const TEAM_PAIRS: [string, string, string][] = [
  ["Q495299", "Q7156", "Galatasaray ↔ FC Barcelona (club → club)"],
  ["Q532893", "Q18656", "Bader Al-Mutawa ↔ Manchester United (player → club)"],
];

const args = process.argv.slice(2);
const rounds = Number(args.find((a) => /^\d+$/.test(a)) ?? 5);
const http = args.find((a) => a.startsWith("--http="))?.slice(7);
const { sql, close } = createDb();

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};

async function run(from: string, to: string): Promise<{ ms: number; r: ConnectResponse }> {
  const t0 = performance.now();
  const r = http
    ? ((await (
        await fetch(`${http}/api/discover/connect?from=${from}&to=${to}&maxHops=6`)
      ).json()) as ConnectResponse)
    : await connect(sql, { from, to, maxHops: 6, alternatives: 2 });
  return { ms: performance.now() - t0, r };
}

const label = (r: ConnectResponse) =>
  r.path
    ? r.path.nodes
        .map((n) => (n.type === "club" ? `[${n.name}${n.years ? ` ${n.years}` : ""}]` : n.name))
        .join(" → ")
    : `— ${r.reason}`;

try {
  if (!http) {
    const t0 = performance.now();
    const g = await getGraph(sql);
    console.log(
      `graph: ${g.graph.nPlayers} players, ${g.graph.nClubs} clubs, ${g.graph.stintCount} dated stints, load ${Math.round(performance.now() - t0)} ms, heap ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB`,
    );
  }
  const qids = [...new Set([...PAIRS, ...TEAM_PAIRS].flatMap(([a, b]) => [a, b]))];
  const rows = await sql<{ id: string; q: string }[]>`
    select id, wikidata_qid as q from players where wikidata_qid in ${sql(qids)}
    union all select id, wikidata_qid as q from teams where wikidata_qid in ${sql(qids)}`;
  const id = new Map(rows.map((r) => [r.q, r.id]));
  const pairs = [...PAIRS, ...TEAM_PAIRS].filter(([a, b, name]) => {
    const ok = id.has(a) && id.has(b);
    if (!ok) console.log(`skip ${name} (not in data)`);
    return ok;
  });
  const times: number[] = [];
  const server: number[] = [];
  for (const [a, b, name] of pairs) {
    const { ms, r } = await run(id.get(a)!, id.get(b)!);
    console.log(
      `\n${name}: ${r.found ? `${r.hops} hops (floor ${r.notabilityFloor})` : "no path"} · first ${ms.toFixed(1)} ms\n  ${label(r)}`,
    );
    for (const alt of r.alternatives) console.log(`  alt: ${label({ ...r, path: alt })}`);
  }
  for (let i = 0; i < rounds; i++)
    for (const [a, b] of pairs) {
      const { ms, r } = await run(id.get(a)!, id.get(b)!);
      times.push(ms);
      server.push(r.tookMs);
    }
  console.log(
    `\n${times.length} requests (${pairs.length} pairs × ${rounds}): client p50 ${pct(times, 50).toFixed(1)} ms, p95 ${pct(times, 95).toFixed(1)} ms, max ${Math.max(...times).toFixed(1)} ms; server tookMs p50 ${pct(server, 50)} p95 ${pct(server, 95)}`,
  );

  // random pairs: well-known (notability ≥ 40) and long-tail (any dated career) players, fixed seed for repeatability
  for (const [label, floor] of [
    ["well-known (≥ 40 sitelinks)", 40],
    ["long tail (any player with a dated career)", 0],
  ] as const) {
    const pool = await sql<{ id: string }[]>`
      select p.id from players p where p.notability >= ${floor} and exists (select 1 from player_career pc where pc.player_id = p.id and pc.start_year is not null)
      order by md5(p.id::text) limit 400`;
    const rt: number[] = [];
    const hops = new Map<string, number>();
    for (let i = 0; i + 1 < pool.length; i += 2) {
      const { ms, r } = await run(pool[i]!.id, pool[i + 1]!.id);
      rt.push(ms);
      const k = r.found ? `${r.hops}` : "none";
      hops.set(k, (hops.get(k) ?? 0) + 1);
    }
    const dist = [...hops]
      .sort()
      .map(([k, v]) => `${k}:${v}`)
      .join(" ");
    console.log(
      `${rt.length} random ${label} pairs: p50 ${pct(rt, 50).toFixed(1)} ms, p95 ${pct(rt, 95).toFixed(1)} ms, max ${Math.max(...rt).toFixed(1)} ms; hops ${dist}`,
    );
  }
} finally {
  await close();
}
