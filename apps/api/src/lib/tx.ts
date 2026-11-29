import type { Db, Tx } from "@pw/db";

const RETRYABLE = new Set(["40P01", "40001"]); // deadlock_detected, serialization_failure

function pgCode(e: unknown): string | undefined {
  const c = e as { cause?: { code?: string }; code?: string } | null;
  return c?.cause?.code ?? c?.code;
}

/**
 * Runs `fn` in a transaction, retrying (up to 3 attempts, small jittered backoff) when Postgres aborts it with a
 * deadlock or serialization failure. Concurrent writers racing for the same slot then resolve to a domain error
 * (e.g. SLOT_TAKEN from the EXCLUDE constraint) instead of a 500.
 */
export async function retryTx<T>(db: Db, fn: (tx: Tx) => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await db.transaction(fn);
    } catch (e) {
      if (i >= attempts || !RETRYABLE.has(pgCode(e) ?? "")) throw e;
      await new Promise((r) => setTimeout(r, 15 * i + Math.random() * 25));
    }
  }
}
