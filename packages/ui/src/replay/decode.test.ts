import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { ClipDocument } from "@pw/contracts";
import {
  MISSING,
  decodeClip,
  decodeFrames,
  encodeFrames,
  fitPitch,
  formatClock,
  parseClipBytes,
  sampleAt,
  textOn,
} from "./decode.ts";

/** 3 frames × 2 entities (ball, one player). */
function doc(frames: number[], extra: Partial<ClipDocument> = {}): ClipDocument {
  return {
    v: 1,
    fps: 25,
    pitch: { l: 105, w: 68 },
    provider: "test",
    attribution: "Data: test",
    teams: { home: { name: "H", color: "#ffffff" }, away: { name: "A", color: "#001536" } },
    entities: [{ k: "ball" }, { k: "p", side: "home", num: 9, name: "Nine" }],
    frames: encodeFrames(frames),
    markers: [{ f: 1, type: "shot", label: "Shot · 9" }],
    ...extra,
  };
}

describe("replay decoder", () => {
  it("decodes little-endian Int16 decimetres with the missing sentinel", () => {
    const buf = new ArrayBuffer(8);
    const v = new DataView(buf);
    [12, -46, MISSING, 525].forEach((n, i) => v.setInt16(i * 2, n, true));
    const b64 = Buffer.from(new Uint8Array(buf)).toString("base64");
    const out = decodeFrames(b64);
    expect(out[0]).toBeCloseTo(1.2);
    expect(out[1]).toBeCloseTo(-4.6);
    expect(Number.isNaN(out[2])).toBe(true);
    expect(out[3]).toBeCloseTo(52.5);
  });

  it("round-trips encode → decode within 5 cm", () => {
    const src = [1.234, -4.56, Number.NaN, Number.NaN, 52.5, -34, 0.04, 0.06];
    const out = decodeFrames(encodeFrames(src));
    src.forEach((s, i) =>
      Number.isNaN(s)
        ? expect(Number.isNaN(out[i])).toBe(true)
        : expect(Math.abs(out[i]! - s)).toBeLessThanOrEqual(0.05),
    );
  });

  it("decodeClip derives frame count, duration and freeze mode", () => {
    const c = decodeClip(doc([0, 0, 10, 0, 1, 0, 11, 0, 2, 0, 12, 0]));
    expect(c.frameCount).toBe(3);
    expect(c.entityCount).toBe(2);
    expect(c.durationS).toBeCloseTo(2 / 25);
    expect(c.freeze).toBe(false);
    expect(decodeClip(doc([0, 0, 1, 1], { freeze: true })).freeze).toBe(true);
    expect(() => decodeClip(doc([0, 0, 1]))).toThrow();
  });

  it("interpolates between frames and falls back to the nearest valid sample", () => {
    const c = decodeClip(doc([0, 0, 10, 0, 2, 4, Number.NaN, Number.NaN, 4, 8, 14, 0]));
    const p = sampleAt(c, 0.5);
    expect(p[0]).toBeCloseTo(1);
    expect(p[1]).toBeCloseTo(2);
    expect(sampleAt(c, 0.25)[2]).toBeCloseTo(10); // frame 1 missing, w < 0.5 → frame 0
    expect(sampleAt(c, 0.75)[2]).toBeNaN();
    expect(sampleAt(c, 1.75)[2]).toBeCloseTo(14);
    expect(sampleAt(c, 99)[0]).toBeCloseTo(4); // clamped
    expect(sampleAt(c, -5)[0]).toBeCloseTo(0);
  });

  it("parses gzip and plain JSON bytes", async () => {
    const d = doc([0, 0, 1, 1]);
    const json = Buffer.from(JSON.stringify(d));
    expect((await parseClipBytes(new Uint8Array(gzipSync(json)))).frameCount).toBe(1);
    expect((await parseClipBytes(new Uint8Array(json))).doc.attribution).toBe("Data: test");
  });

  it("pitch transform maps centre / corners with y up", () => {
    const tf = fitPitch(1110, 740, 3);
    expect(tf.scale).toBeCloseTo(10);
    expect(tf.toPx(0, 0)).toEqual([555, 370]);
    const [x, y] = tf.toPx(-52.5, 34);
    expect(x).toBeCloseTo(30);
    expect(y).toBeCloseTo(30);
  });

  it("helpers", () => {
    expect(formatClock(75.9)).toBe("1:15");
    expect(textOn("#ffffff")).toBe("#0A0D0B");
    expect(textOn("#001536")).toBe("#EEF2EC");
  });
});
