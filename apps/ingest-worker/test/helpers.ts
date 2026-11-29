import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FetchLike } from "@pw/providers";

export const fixtureBody = (name: string): string => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

/** Scripted fetch: each call shifts the next recorded body; records URLs. No network. */
export function scriptedFetch(queue: string[], headers: Record<string, string> = {}) {
  const urls: string[] = [];
  const f: FetchLike = async (url) => {
    urls.push(url);
    const body = queue.shift();
    if (body === undefined) throw new Error(`unexpected provider call ${url}`);
    return {
      status: 200,
      headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
      json: async () => JSON.parse(body),
      text: async () => body,
      arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer,
    };
  };
  return { f, urls, queue };
}

export const silentLog = { info: () => {}, warn: () => {}, error: () => {} };
