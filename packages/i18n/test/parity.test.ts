import { describe, expect, it } from "vitest";
import { loadResources, translate } from "../src/node.ts";
import { resources } from "../src/index.ts";

function keys(obj: unknown, prefix = ""): string[] {
  if (typeof obj !== "object" || obj === null) return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe("i18n parity", () => {
  const res = loadResources();
  for (const ns of Object.keys(res.en)) {
    for (const lng of ["tr", "ar"] as const) {
      it(`${lng}/${ns} has every en key`, () => {
        const have = new Set(keys(res[lng][ns] ?? {}));
        const missing = keys(res.en[ns]).filter((k) => !have.has(k));
        expect(missing).toEqual([]);
      });
    }
  }
  it("interpolates", () => {
    expect(translate("common:greeting", "en", { name: "Ada" })).toBe("Hello, Ada");
    expect(translate("greeting", "xx", { name: "Ada" })).toBe("Hello, Ada");
  });
  it("browser glob loader sees the same namespaces", () => {
    expect(Object.keys(resources.en).sort()).toEqual(Object.keys(res.en).sort());
  });
});
