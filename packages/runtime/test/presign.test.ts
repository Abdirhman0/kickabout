import { afterEach, describe, expect, it } from "vitest";
import { storage } from "../src/index.ts";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("storage.presign", () => {
  it("signs directly against a bare public endpoint (MinIO itself)", async () => {
    process.env.S3_ENDPOINT = "http://localhost:9000";
    process.env.S3_PUBLIC_ENDPOINT = "http://localhost:9000";
    const u = new URL(await storage.presign("sim/clips/x.json.gz", 600));
    expect(u.origin).toBe("http://localhost:9000");
    expect(u.pathname).toBe("/pitchworld/sim/clips/x.json.gz");
    expect(u.searchParams.get("X-Amz-Expires")).toBe("600");
  });

  it("behind a path-stripping proxy: signed for the internal host + unprefixed path, served under the prefix", async () => {
    process.env.S3_ENDPOINT = "http://minio:9000";
    process.env.S3_PUBLIC_ENDPOINT = "http://localhost:8080/s3/";
    const u = new URL(await storage.presign("sim/clips/x.json.gz", 600));
    expect(u.origin).toBe("http://localhost:8080");
    // Caddy strips /s3 and sends Host: minio:9000 — exactly what was signed
    expect(u.pathname).toBe("/s3/pitchworld/sim/clips/x.json.gz");
    expect(u.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(u.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  });
});
