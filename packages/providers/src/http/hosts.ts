// The ONLY place that knows provider hostnames (ESLint rule `no-restricted-syntax`, see eslint.config.js).
// Everything else reaches providers through BudgetedClient (../budget/client.ts), which calls `providerGet` below.

export type ProviderName = "apifootball" | "footballdata";

export const PROVIDER_BASE: Record<ProviderName, string> = {
  apifootball: process.env.APIFOOTBALL_BASE || "https://v3.football.api-sports.io",
  footballdata: process.env.FOOTBALLDATA_BASE || "https://api.football-data.org/v4",
};

/** Media hosts we may download logos from (6.7). */
const MEDIA_HOSTS = [/(^|\.)api-sports\.io$/, /(^|\.)football-data\.org$/, /(^|\.)crests\.football-data\.org$/];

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
    if (u.protocol !== "https:") return null;
    host = u.hostname;
  } catch {
    return null;
  }
  if (!MEDIA_HOSTS.some((re) => re.test(host))) return null;
  const res = await fetchImpl(url);
  if (res.status !== 200) return { status: res.status, contentType: "", bytes: Buffer.alloc(0) };
  return { status: 200, contentType: res.headers.get("content-type") ?? "image/png", bytes: Buffer.from(await res.arrayBuffer()) };
}
