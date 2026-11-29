import type { Redis } from "ioredis";

// Atomic token bucket: capacity `cap`, refill `cap` tokens per `windowMs`. Returns 0 when a token was taken,
// otherwise the milliseconds until one is available (nothing is taken).
const LUA = `
local key = KEYS[1]
local cap = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local d = redis.call('HMGET', key, 't', 'ts')
local t = tonumber(d[1])
local ts = tonumber(d[2])
if t == nil then t = cap end
if ts == nil then ts = now end
if now > ts then t = math.min(cap, t + (now - ts) * rate) end
local wait = 0
if t >= 1 then
  t = t - 1
else
  wait = math.ceil((1 - t) / rate)
end
redis.call('HSET', key, 't', tostring(t), 'ts', tostring(math.max(now, ts)))
redis.call('PEXPIRE', key, 600000)
return wait
`;

/** Redis per-minute token bucket shared by all processes (§6.2): `perMinute` tokens / 60 s. */
export class TokenBucket {
  constructor(
    private readonly redis: Redis,
    private readonly key: string,
    private readonly perMinute: number,
    private readonly now: () => number = () => Date.now(),
    private readonly windowMs = 60_000,
  ) {}

  /** Try to take one token. Returns 0 on success, else ms to wait. */
  async take(): Promise<number> {
    const rate = this.perMinute / this.windowMs;
    const r = await this.redis.eval(LUA, 1, this.key, String(this.perMinute), String(rate), String(this.now()));
    return Number(r);
  }

  /** Take a token, waiting (sleep) up to `maxWaitMs`. Returns false if it would have to wait longer. */
  async acquire(maxWaitMs: number, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<boolean> {
    let waited = 0;
    for (;;) {
      const w = await this.take();
      if (w === 0) return true;
      if (waited + w > maxWaitMs) return false;
      await sleep(w);
      waited += w;
    }
  }
}
