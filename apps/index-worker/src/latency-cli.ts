// `pnpm --filter @pw/index-worker latency [baseUrl] [rounds]` — p50/p95 of /api/search over a realistic query mix
// (includes prefix filters and typos). Default target: the graph workstream's api on :3200.
const base = process.argv[2] ?? "http://localhost:3200";
const rounds = Number(process.argv[3] ?? 10);
const QUERIES = [
  "gs", "galatasaray", "Galatasaray SK", "galatasray", "fener", "besiktas", "man utd", "barca", "real madrid", "bayern",
  "messi", "ronaldo", "icardi", "osimhen", "t: ajax", "p: salah", "l: premier", "c: turkey", "m: goal", "juve",
  "liverpool", "arsenal", "psg", "benfica", "porto", "kuwait", "qadsia", "al hilal", "boca", "flamengo",
];
const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;
// warm-up
for (const q of QUERIES) await fetch(`${base}/api/search?q=${encodeURIComponent(q)}`);
const client: number[] = [];
const server: number[] = [];
for (let r = 0; r < rounds; r++) {
  for (const q of QUERIES) {
    const t0 = performance.now();
    const res = await fetch(`${base}/api/search?q=${encodeURIComponent(q)}&limit=5`);
    const body = (await res.json()) as { tookMs?: number };
    client.push(performance.now() - t0);
    if (typeof body.tookMs === "number") server.push(body.tookMs);
  }
}
client.sort((a, b) => a - b);
server.sort((a, b) => a - b);
const fmt = (x: number) => Math.round(x * 10) / 10;
console.log(JSON.stringify({ requests: client.length, client: { p50: fmt(pct(client, 50)), p95: fmt(pct(client, 95)), max: fmt(client[client.length - 1]!) }, server: { p50: fmt(pct(server, 50)), p95: fmt(pct(server, 95)) } }));

export {};
