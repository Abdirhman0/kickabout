// Polite Wikidata SPARQL client (§2, §10.1): 1 concurrent query, >= 1 s between queries,
// 3 retries with exponential backoff on 429 / 5xx / timeouts, User-Agent from WIKIDATA_USER_AGENT,
// raw results cached on disk and never re-downloaded.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { env, repoRoot } from "@pw/runtime";

export const WDQS_URL = "https://query.wikidata.org/sparql";
const ENTITY_PREFIX = "http://www.wikidata.org/entity/";

/** A result row: variable → plain string value (entity URIs shortened to their QID). */
export type Row = Record<string, string>;

export interface CacheFile {
  type: string;
  key: string;
  fetchedAt: string;
  rows: Row[];
}

export class QueryTimeout extends Error {}

/** Default raw cache: the MAIN checkout's data/raw (survives worktree cleanup). */
export function dataDir(): string {
  const fromEnv = process.env.DATA_DIR;
  if (fromEnv) return fromEnv;
  // worktrees live at <main>/.claude/worktrees/<name>; fall back to this checkout's data/raw
  const root = repoRoot();
  const m = /^(.*)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/.exec(root);
  return join(m ? m[1]! : root, "data", "raw");
}

export function cachePath(type: string, key: string): string {
  return join(dataDir(), "wikidata", type, `${key}.json`);
}

export function readCache(type: string, key: string): CacheFile | null {
  const p = cachePath(type, key);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8")) as CacheFile;
}

export function writeCache(type: string, key: string, rows: Row[]): void {
  const p = cachePath(type, key);
  mkdirSync(dirname(p), { recursive: true });
  const body: CacheFile = { type, key, fetchedAt: new Date().toISOString(), rows };
  writeFileSync(p, JSON.stringify(body));
}

const queriesDir = resolve(dirname(fileURLToPath(import.meta.url)), "../queries");

/** Loads `queries/<name>.rq` and substitutes `{{VAR}}` placeholders. */
export function loadQuery(name: string, vars: Record<string, string> = {}): string {
  let q = readFileSync(join(queriesDir, `${name}.rq`), "utf8");
  for (const [k, v] of Object.entries(vars)) q = q.split(`{{${k}}}`).join(v);
  if (/\{\{[A-Z]+\}\}/.test(q)) throw new Error(`unfilled placeholder in ${name}.rq`);
  return q;
}

export function simplifyBindings(bindings: Array<Record<string, { value: string }>>): Row[] {
  return bindings.map((b) => {
    const row: Row = {};
    for (const [k, v] of Object.entries(b)) row[k] = v.value.startsWith(ENTITY_PREFIX) ? v.value.slice(ENTITY_PREFIX.length) : v.value;
    return row;
  });
}

export interface SparqlOptions {
  endpoint?: string;
  userAgent?: string;
  minGapMs?: number;
  retries?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class SparqlClient {
  private last = 0;
  private lastDuration = 0;
  private chain: Promise<unknown> = Promise.resolve();
  readonly stats = { queries: 0, retries: 0, failures: 0, ms: 0 };
  private o: Required<Omit<SparqlOptions, "log">> & Pick<SparqlOptions, "log">;

  constructor(opts: SparqlOptions = {}) {
    this.o = {
      endpoint: opts.endpoint ?? WDQS_URL,
      userAgent: opts.userAgent ?? env.str("WIKIDATA_USER_AGENT", "PitchWorldShowcase/1.0 (contact: demo@example.com)"),
      minGapMs: opts.minGapMs ?? 1000,
      retries: opts.retries ?? 3,
      timeoutMs: opts.timeoutMs ?? 75_000,
      fetchImpl: opts.fetchImpl ?? fetch,
      sleep: opts.sleep ?? realSleep,
      log: opts.log,
    };
  }

  /** Runs a query; calls are serialised (1 concurrent) and spaced by >= minGapMs. */
  query(q: string): Promise<Row[]> {
    const run = this.chain.then(() => this.runWithRetry(q));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async runWithRetry(q: string): Promise<Row[]> {
    let attempt = 0;
    for (;;) {
      // >= 1 s between queries, plus a pause proportional to the previous query's server time so the
      // WDQS per-client budget (~60 s of query time per minute) is never saturated
      const gap = this.last + Math.max(this.o.minGapMs, this.lastDuration * 0.3) - Date.now();
      if (gap > 0) await this.o.sleep(gap);
      const t0 = Date.now();
      try {
        this.stats.queries++;
        const rows = await this.once(q);
        this.lastDuration = Date.now() - t0;
        this.stats.ms += this.lastDuration;
        return rows;
      } catch (e) {
        const retryable = e instanceof RetryableError || e instanceof QueryTimeout;
        if (!retryable || attempt >= this.o.retries) {
          this.stats.failures++;
          throw e;
        }
        // a server-side timeout of the same query is unlikely to succeed again: let the caller split it
        if (e instanceof QueryTimeout && attempt >= 1) {
          this.stats.failures++;
          throw e;
        }
        attempt++;
        this.stats.retries++;
        const wait = e instanceof RetryableError && e.retryAfterMs ? e.retryAfterMs : 2000 * 2 ** (attempt - 1);
        this.o.log?.("sparql retry", { attempt, wait, reason: e.message });
        await this.o.sleep(wait);
      } finally {
        this.last = Date.now();
      }
    }
  }

  private async once(q: string): Promise<Row[]> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs);
    let res: Response;
    try {
      res = await this.o.fetchImpl(this.o.endpoint, {
        method: "POST",
        headers: {
          "User-Agent": this.o.userAgent,
          Accept: "application/sparql-results+json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: `query=${encodeURIComponent(q)}`,
        signal: ctl.signal,
      });
    } catch (e) {
      if (ctl.signal.aborted) throw new QueryTimeout("client timeout");
      throw new RetryableError(`network: ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    if (res.status === 429) {
      const ra = Number(res.headers.get("retry-after"));
      throw new RetryableError("HTTP 429", Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
    }
    if (res.status >= 500 || /TimeoutException|QueryTimeoutException/.test(text.slice(0, 4000))) {
      if (/TimeoutException/.test(text.slice(0, 4000))) throw new QueryTimeout("server timeout");
      throw new RetryableError(`HTTP ${res.status}`);
    }
    if (!res.ok) throw new Error(`SPARQL HTTP ${res.status}: ${text.slice(0, 300)}`);
    let json: { results: { bindings: Array<Record<string, { value: string }>> } };
    try {
      json = JSON.parse(text);
    } catch {
      // truncated JSON = the server hit its time limit mid-stream
      throw new QueryTimeout("truncated response");
    }
    return simplifyBindings(json.results.bindings);
  }
}

export class RetryableError extends Error {
  constructor(msg: string, readonly retryAfterMs?: number) {
    super(msg);
  }
}

/**
 * Runs a batched query over `items`; on a timeout the batch is split in halves recursively
 * (down to single items, which are skipped if they still time out).
 */
export async function queryBatched(
  client: SparqlClient,
  items: string[],
  build: (batch: string[]) => string,
  onSkip?: (item: string) => void,
): Promise<Row[]> {
  try {
    return await client.query(build(items));
  } catch (e) {
    if (!(e instanceof QueryTimeout)) throw e;
    if (items.length <= 1) {
      if (items[0]) onSkip?.(items[0]);
      return [];
    }
    const mid = Math.ceil(items.length / 2);
    const a = await queryBatched(client, items.slice(0, mid), build, onSkip);
    const b = await queryBatched(client, items.slice(mid), build, onSkip);
    return a.concat(b);
  }
}
