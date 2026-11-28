import type { Redis } from "ioredis";

export const LOCK_KEY = "lock:ingest";
export const LOCK_TTL_MS = 30_000;
export const RENEW_MS = 10_000;

const RENEW = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;

/**
 * Redis leader lock (§3.2): exactly one active ingest worker. Acquire with SET NX PX 30 s, renew every 10 s
 * (compare-and-pexpire), and step down immediately when a renewal fails.
 */
export class LeaderLock {
  private timer: NodeJS.Timeout | null = null;
  leader = false;

  constructor(
    private readonly redis: Redis,
    readonly id: string,
    private readonly hooks: { onAcquire: () => void | Promise<void>; onLose: () => void | Promise<void> },
    private readonly opts = { key: LOCK_KEY, ttlMs: LOCK_TTL_MS, renewMs: RENEW_MS },
  ) {}

  async tryAcquire(): Promise<boolean> {
    const r = await this.redis.set(this.opts.key, this.id, "PX", this.opts.ttlMs, "NX");
    return r === "OK";
  }

  async renew(): Promise<boolean> {
    return Number(await this.redis.eval(RENEW, 1, this.opts.key, this.id, String(this.opts.ttlMs))) === 1;
  }

  private async loop(): Promise<void> {
    try {
      if (this.leader) {
        if (!(await this.renew())) {
          this.leader = false;
          await this.hooks.onLose();
        }
      } else if (await this.tryAcquire()) {
        this.leader = true;
        await this.hooks.onAcquire();
      }
    } catch {
      if (this.leader) {
        this.leader = false;
        await this.hooks.onLose();
      }
    }
    this.timer = setTimeout(() => void this.loop(), this.opts.renewMs);
  }

  start(): void {
    void this.loop();
  }

  async stop(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (this.leader) {
      this.leader = false;
      await this.hooks.onLose();
      await this.redis.eval(RELEASE, 1, this.opts.key, this.id).catch(() => 0);
    }
  }
}
