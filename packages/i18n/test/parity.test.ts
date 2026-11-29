import { describe, expect, it } from "vitest";
import { loadResources, translate } from "../src/node.ts";
import { enResources, loadLocale } from "../src/index.ts";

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
    expect(Object.keys(enResources).sort()).toEqual(Object.keys(res.en).sort());
  });
  it("lazy loader returns every namespace for tr and ar", async () => {
    for (const lng of ["tr", "ar"] as const) expect(Object.keys(await loadLocale(lng)).sort()).toEqual(Object.keys(res[lng]).sort());
  });
});
