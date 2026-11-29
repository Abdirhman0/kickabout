import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../src/contrast.ts";
import { buildCss, checkContrast, type TokenFile } from "../src/build.ts";
import { themes } from "../src/tokens.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8")) as TokenFile;

describe("contrast", () => {
  it("computes black/white = 21", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
  });
  it("every listed pair passes AA in light and dark", () => {
    const bad = checkContrast(file).filter((r) => !r.ok);
    expect(bad).toEqual([]);
  });
  it("both themes define the same semantic tokens", () => {
    expect(Object.keys(themes.dark).sort()).toEqual(Object.keys(themes.light).sort());
  });
  it("generated CSS is up to date with tokens.json", () => {
    expect(readFileSync(join(root, "src/tokens.css"), "utf8")).toBe(buildCss(file));
  });
  it("CSS honours the OS preference unless a theme is forced", () => {
    const css = buildCss(file);
    expect(css).toContain('[data-theme="dark"]');
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain(':root:not([data-theme="light"])');
    expect(css).toContain("--bg-0: var(--bg);");
  });
});
