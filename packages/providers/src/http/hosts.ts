// The ONLY place that knows provider hostnames (ESLint rule `no-restricted-syntax`, see eslint.config.js).
// Everything else reaches providers through BudgetedClient (../budget/client.ts), which calls `providerGet` below.

export type ProviderName = "apifootball" | "footballdata";

export const PROVIDER_BASE: Record<ProviderName, string> = {
  apifootball: process.env.APIFOOTBALL_BASE || "https://v3.football.api-sports.io",
  footballdata: process.env.FOOTBALLDATA_BASE || "https://api.football-data.org/v4",
};

/** Media hosts we may download logos from (6.7). */
const MEDIA_HOSTS = [
  /(^|\.)api-sports\.io$/,
  /(^|\.)football-data\.org$/,
  /(^|\.)crests\.football-data\.org$/,
  /(^|\.)espncdn\.com$/,
  /(^|\.)thesportsdb\.com$/,
];

// ── Key-less open sources (v2 Phase C) ──────────────────────────────────────
// Unofficial public endpoints: fine for a private showcase, licensed data is needed for a public launch (docs/MATCH_DATA.md).
export type OpenSourceName = "espn" | "thesportsdb";

export const OPEN_BASE: Record<OpenSourceName, string> = {
  espn: process.env.ESPN_BASE || "https://site.api.espn.com/apis/site/v2/sports/soccer",
  // v1 free test key "123" (the old key "3" is disabled)
  thesportsdb: `${process.env.THESPORTSDB_BASE || "https://www.thesportsdb.com/api/v1/json"}/${process.env.THESPORTSDB_KEY || "123"}`,
};

export function buildOpenUrl(source: OpenSourceName, path: string, params: Record<string, string | number | undefined> = {}): string {
  const u = new URL(OPEN_BASE[source].replace(/\/$/, "") + (path.startsWith("/") ? path : `/${path}`));
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  return u.toString();
}

/** One HTTP GET to a key-less source. Called exclusively by OpenClient (../open/client.ts). */
export async function openGet(
  fetchImpl: FetchLike,
  source: OpenSourceName,
  path: string,
  params: Record<string, string | number | undefined>,
  userAgent: string,
  timeoutMs = 15_000,
): Promise<RawResponse & { url: string }> {
  const url = buildOpenUrl(source, path, params);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { headers: { "user-agent": userAgent, accept: "application/json" }, signal: ctrl.signal });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { raw: text.slice(0, 500) };
    }
    const h: Record<string, string> = {};
    for (const n of ["retry-after", "content-type"]) {
      const v = res.headers.get(n);
      if (v !== null) h[n] = v;
    }
    return { status: res.status, headers: h, body, url };
  } finally {
    clearTimeout(t);
  }
}

/** ESPN serves a generic placeholder crest for teams without a logo; treat it as "no logo". */
export function isPlaceholderLogo(url: string | null | undefined): boolean {
  return !url || /default-team-logo|\/combiner\/i\?img=.*default/i.test(url);
}

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export type RawResponse = { status: number; headers: Record<string, string>; body: unknown };

const HEADER_NAMES = [
  "x-ratelimit-requests-limit",
  "x-ratelimit-requests-remaining",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-requests-available-minute",
  "x-requestcounter-reset",
  "retry-after",
];

export function buildUrl(provider: ProviderName, endpoint: string, params: Record<string, string | number | undefined>): string {
  const u = new URL(PROVIDER_BASE[provider].replace(/\/$/, "") + (endpoint.startsWith("/") ? endpoint : `/${endpoint}`));
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  return u.toString();
}

/** One HTTP GET to a provider. Called exclusively by BudgetedClient. */
export async function providerGet(
  fetchImpl: FetchLike,
  provider: ProviderName,
  key: string,
  endpoint: string,
  params: Record<string, string | number | undefined>,
  timeoutMs = 15_000,
): Promise<RawResponse> {
  const headers: Record<string, string> =
    provider === "apifootball" ? { "x-apisports-key": key, accept: "application/json" } : { "X-Auth-Token": key, accept: "application/json" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(buildUrl(provider, endpoint, params), { headers, signal: ctrl.signal });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { raw: text.slice(0, 2000) };
    }
    const h: Record<string, string> = {};
    for (const n of HEADER_NAMES) {
      const v = res.headers.get(n);
      if (v !== null) h[n] = v;
    }
    return { status: res.status, headers: h, body };
  } finally {
    clearTimeout(t);
  }
}

/** Downloads a provider media file (team/league logo). Only provider media hosts are allowed. */
export async function fetchMedia(fetchImpl: FetchLike, url: string): Promise<{ status: number; contentType: string; bytes: Buffer } | null> {
  let host: string;
  try {
    const u = new URL(url);
    // some ESPN league logos are published as http:// — upgrade known media hosts
    if (u.protocol === "http:" && MEDIA_HOSTS.some((re) => re.test(u.hostname))) u.protocol = "https:";
    if (u.protocol !== "https:") return null;
    host = u.hostname;
    url = u.toString();
  } catch {
    return null;
  }
  if (!MEDIA_HOSTS.some((re) => re.test(host))) return null;
  const get = async (u: string) => {
    const res = await fetchImpl(u, { headers: { "user-agent": process.env.PROVIDER_USER_AGENT || "KickaboutShowcase/0.1" } });
    if (res.status !== 200) return { status: res.status, contentType: "", bytes: Buffer.alloc(0) };
    return { status: 200, contentType: res.headers.get("content-type") ?? "image/png", bytes: Buffer.from(await res.arrayBuffer()) };
  };
  // Optional relay for networks that filter a media CDN (e.g. an ISP blocking espncdn.com):
  // LOGO_FETCH_PROXY="https://wsrv.nl/?url={url}&w=256&output=png" — used only when the direct download fails.
  const proxy = process.env.LOGO_FETCH_PROXY;
  try {
    const direct = await get(url);
    if (direct.status === 200 || !proxy) return direct;
  } catch (e) {
    if (!proxy) throw e;
  }
  return get(proxy.replace("{url}", encodeURIComponent(url.replace(/^https:\/\//, ""))));
}
