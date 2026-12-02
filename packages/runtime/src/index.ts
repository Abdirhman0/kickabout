import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Redis, type RedisOptions } from "ioredis";
import Fastify, { type FastifyInstance } from "fastify";
import {
  S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand, type PutObjectCommandInput,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// ── env ─────────────────────────────────────────────────────────────────────
/** Loads the repo-root .env (if present) without overriding variables already set. */
export function loadEnv(): void {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const f = join(dir, ".env");
    if (existsSync(f)) {
      for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/.exec(line);
        if (!m) continue;
        const key = m[1]!;
        let val = m[2] ?? "";
        if (/^".*"$/.test(val) || /^'.*'$/.test(val)) val = val.slice(1, -1);
        if (process.env[key] === undefined) process.env[key] = val;
      }
      return;
    }
    dir = resolve(dir, "..");
  }
}
loadEnv();

export const env = {
  str: (k: string, d?: string): string => {
    const v = process.env[k];
    if (v === undefined || v === "") {
      if (d === undefined) throw new Error(`missing env ${k}`);
      return d;
    }
    return v;
  },
  int: (k: string, d: number): number => {
    const v = process.env[k];
    return v ? Number.parseInt(v, 10) : d;
  },
  bool: (k: string, d: boolean): boolean => {
    const v = process.env[k];
    return v === undefined || v === "" ? d : ["1", "true", "yes", "on"].includes(v.toLowerCase());
  },
  list: (k: string): string[] => (process.env[k] ?? "").split(",").map((s) => s.trim()).filter(Boolean),
};

export const repoRoot = (): string => resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

// ── logging ─────────────────────────────────────────────────────────────────
export function logger(service: string) {
  const log = (level: string, msg: string, extra?: Record<string, unknown>) => {
    const line = JSON.stringify({ t: new Date().toISOString(), level, service, msg, ...extra });
    if (level === "error") console.error(line);
    else if (process.env.LOG_LEVEL !== "silent") console.log(line);
  };
  return {
    info: (msg: string, extra?: Record<string, unknown>) => log("info", msg, extra),
    warn: (msg: string, extra?: Record<string, unknown>) => log("warn", msg, extra),
    error: (msg: string, extra?: Record<string, unknown>) => log("error", msg, extra),
  };
}
export type Logger = ReturnType<typeof logger>;

// ── redis ───────────────────────────────────────────────────────────────────
export function createRedis(url = env.str("REDIS_URL", "redis://localhost:6379"), opts: RedisOptions = {}): Redis {
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true, ...opts });
}

// ── s3 / minio ──────────────────────────────────────────────────────────────
export function s3Config() {
  return {
    endpoint: env.str("S3_ENDPOINT", "http://localhost:9000"),
    publicEndpoint: env.str("S3_PUBLIC_ENDPOINT", env.str("S3_ENDPOINT", "http://localhost:9000")),
    bucket: env.str("S3_BUCKET", "pitchworld"),
    accessKeyId: env.str("S3_ACCESS_KEY", "pwadmin"),
    secretAccessKey: env.str("S3_SECRET_KEY", "pwpwpwpw"),
  };
}

export function createS3(endpoint = s3Config().endpoint): S3Client {
  const c = s3Config();
  return new S3Client({
    endpoint,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  });
}

export const storage = {
  async put(key: string, body: PutObjectCommandInput["Body"], contentType: string, extra: Partial<PutObjectCommandInput> = {}) {
    const c = s3Config();
    await createS3().send(new PutObjectCommand({ Bucket: c.bucket, Key: key, Body: body, ContentType: contentType, ...extra }));
  },
  async exists(key: string): Promise<boolean> {
    try {
      await createS3().send(new HeadObjectCommand({ Bucket: s3Config().bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  },
  async getBuffer(key: string): Promise<Buffer | null> {
    try {
      const r = await createS3().send(new GetObjectCommand({ Bucket: s3Config().bucket, Key: key }));
      return Buffer.from(await r.Body!.transformToByteArray());
    } catch {
      return null;
    }
  },
  /** Public (anonymous-read prefixes: logos/, graph/) URL as seen by browsers. */
  publicUrl(key: string): string {
    // Private buckets (Railway) can't serve anonymous reads: route through the API's /media proxy instead.
    const proxy = env.str("MEDIA_PROXY_BASE", process.env.RAILWAY_ENVIRONMENT_NAME ? "/api/media" : "");
    if (proxy) return `${proxy.replace(/\/$/, "")}/${key}`;
    const c = s3Config();
    return `${c.publicEndpoint.replace(/\/$/, "")}/${c.bucket}/${key}`;
  },
  /**
   * Presigned GET valid for `seconds` (default 10 min) as seen by browsers.
   * A public endpoint with a path (`http://localhost:8080/s3`) is a path-stripping reverse proxy (Caddy
   * `handle_path /s3/*`, `header_up Host <internal host>`): MinIO then receives the internal host and the unprefixed
   * path, so the URL is signed against the internal endpoint and re-pointed at the proxy. Without a path the public
   * endpoint is MinIO itself and is signed directly.
   */
  async presign(key: string, seconds = 600): Promise<string> {
    const c = s3Config();
    const cmd = new GetObjectCommand({ Bucket: c.bucket, Key: key });
    const pub = new URL(c.publicEndpoint);
    const prefix = pub.pathname.replace(/\/+$/, "");
    if (!prefix) return getSignedUrl(createS3(c.publicEndpoint), cmd, { expiresIn: seconds });
    const signed = new URL(await getSignedUrl(createS3(c.endpoint), cmd, { expiresIn: seconds }));
    return `${pub.origin}${prefix}${signed.pathname}${signed.search}`;
  },
};

// ── health server for workers ───────────────────────────────────────────────
export type ReadyCheck = () => Promise<void>;

/** Adds GET /healthz (liveness) and GET /readyz (all dependency checks pass) to a Fastify instance. */
export function addHealthRoutes(app: FastifyInstance, checks: Record<string, ReadyCheck>): void {
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_req, reply) => {
    const results: Record<string, string> = {};
    let ok = true;
    await Promise.all(
      Object.entries(checks).map(async ([name, fn]) => {
        try {
          await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2000))]);
          results[name] = "ok";
        } catch (e) {
          ok = false;
          results[name] = e instanceof Error ? e.message : String(e);
        }
      }),
    );
    return reply.code(ok ? 200 : 503).send({ ok, checks: results });
  });
}

/** Starts a tiny HTTP server exposing only health routes (for workers). */
export async function startHealthServer(port: number, checks: Record<string, ReadyCheck>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  addHealthRoutes(app, checks);
  await app.listen({ port, host: "0.0.0.0" });
  return app;
}

export const checks = {
  redis: (r: Redis): ReadyCheck => async () => {
    if ((await r.ping()) !== "PONG") throw new Error("no pong");
  },
  postgres: (sql: { unsafe: (q: string) => Promise<unknown> }): ReadyCheck => async () => {
    await sql.unsafe("select 1");
  },
  http: (url: string): ReadyCheck => async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  },
  s3: (): ReadyCheck => async () => {
    const r = await fetch(`${s3Config().endpoint}/minio/health/live`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  },
};

/** Runs `fn` on SIGINT/SIGTERM, then exits. */
export function onShutdown(fn: () => Promise<void> | void): void {
  let done = false;
  const handler = async () => {
    if (done) return;
    done = true;
    try {
      await fn();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGINT", handler);
  process.on("SIGTERM", handler);
}
