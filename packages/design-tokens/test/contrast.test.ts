import { describe, expect, it } from "vitest";
import { contrastRatio } from "../src/contrast.ts";

describe("contrast", () => {
  it("computes black/white = 21", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
  });
  it("chalk on night passes AA", () => {
    expect(contrastRatio("#EEF2EC", "#0A0D0B")).toBeGreaterThan(4.5);
  });
});
