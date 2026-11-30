import { describe, expect, it } from "vitest";
import type { StyleSpecification } from "maplibre-gl";
import { colors, themes } from "@pw/design-tokens";
import { gridToRules, rulesToGrid } from "../src/features/owner/api.ts";
import { floodlightStyle } from "../src/features/play/map.tsx";
import i18n from "../src/lib/i18n.ts";
import { PLAY_NOTIFY } from "@pw/contracts";

describe("pricing grid ⇄ rules", () => {
  it("round-trips a Kuwait evening schedule that closes after midnight", () => {
    const rules = [
      { weekday: 4, openTime: "16:00", closeTime: "19:00", slotMinutes: 60, priceMinor: 10000, peak: false },
      { weekday: 4, openTime: "19:00", closeTime: "02:00", slotMinutes: 60, priceMinor: 14000, peak: true },
    ];
    const grid = rulesToGrid(rules);
    expect(grid[4]!.filter((c) => c.open)).toHaveLength(10);
    expect(grid[4]![19]).toMatchObject({ open: true, priceMinor: 14000, peak: true }); // 01:00 next morning
    expect(gridToRules(grid, 60)).toEqual(rules);
  });
  it("stores runs that start after midnight under the next weekday", () => {
    const grid = rulesToGrid([]);
    grid[6]![18] = { open: true, priceMinor: 5, peak: false }; // Saturday business day, 00:00
    expect(gridToRules(grid, 90)).toEqual([{ weekday: 0, openTime: "00:00", closeTime: "01:00", slotMinutes: 90, priceMinor: 5, peak: false }]);
    expect(rulesToGrid(gridToRules(grid, 90))[6]![18]!.open).toBe(true);
  });
  it("09:00–24:00 closes at 24:00", () => {
    const r = [{ weekday: 1, openTime: "09:00", closeTime: "24:00", slotMinutes: 60, priceMinor: 1, peak: false }];
    expect(gridToRules(rulesToGrid(r), 60)).toEqual(r);
  });
});

describe("floodlight map style", () => {
  it("recolours a light basemap and forces Latin labels", () => {
    const style = {
      version: 8,
      sources: {},
      layers: [
        { id: "background", type: "background", paint: { "background-color": "#fff" } },
        { id: "water", type: "fill", source: "x", paint: { "fill-color": "#ccc" } },
        { id: "label_city", type: "symbol", source: "x", layout: { "text-field": "{name}" }, paint: { "text-color": "#000" } },
      ],
    } as unknown as StyleSpecification;
    const out = floodlightStyle(style).layers as unknown as { paint: Record<string, unknown>; layout?: Record<string, unknown> }[];
    expect(out[0]!.paint["background-color"]).toBe(colors["bg-0"]);
    expect(out[1]!.paint["fill-color"]).not.toBe("#ccc");
    expect(out[2]!.paint["text-color"]).toBe(themes.dark.ink);
    expect(JSON.stringify(out[2]!.layout!["text-field"])).toContain("name:latin");
  });
});

describe("play i18n", () => {
  it("has a title/body for every Play notification in en/tr/ar", () => {
    for (const lng of ["en", "tr", "ar"]) {
      for (const key of Object.values(PLAY_NOTIFY)) {
        expect(i18n.exists(`play:notify.${key}.title`, { lng })).toBe(true);
        expect(i18n.exists(`play:notify.${key}.body`, { lng })).toBe(true);
      }
    }
  });
  it("pluralises Arabic counts", async () => {
    await i18n.changeLanguage("ar");
    expect(i18n.t("play:team.members", { count: 2 })).toBe("عضوان");
    await i18n.changeLanguage("en");
    expect(i18n.t("play:team.members", { count: 3 })).toBe("3 members");
  });
});
