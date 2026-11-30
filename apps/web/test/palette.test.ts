import { describe, expect, it } from "vitest";
import { itemValue, nextGroupValue, resolveAction } from "../src/features/search/palette.ts";
import { displayName, seasonLabel } from "../src/features/discover/api.ts";

const h = (type: "team" | "player" | "fixture" | "country" | "pitch" | "am_team" | "moment" | "coach", id = "x") => ({ id, type, name: id, subtitle: null, countryIso2: "TR", isLive: false, distanceKm: null });

describe("palette", () => {
  it("Tab cycles groups and wraps", () => {
    const groups = [
      { group: "teams" as const, hits: [h("team", "a"), h("team", "b")] },
      { group: "players" as const, hits: [h("player", "c")] },
    ];
    expect(nextGroupValue(groups, itemValue("teams", h("team", "b")))).toBe("players:player:c");
    expect(nextGroupValue(groups, "players:player:c")).toBe("teams:team:a");
    expect(nextGroupValue(groups, "teams:team:a", -1)).toBe("players:player:c");
  });
  it("players and clubs open the Discover profiles; fixtures fly or open Matches", () => {
    expect(resolveAction(h("fixture", "f"), { hasFlyTo: true })).toEqual({ kind: "flyTo" });
    expect(resolveAction(h("fixture", "f"), { hasFlyTo: false })).toEqual({ kind: "navigate", to: "/matches", search: { fixture: "f" } });
    expect(resolveAction(h("team", "t"), { hasFlyTo: false })).toMatchObject({ to: "/discover/team/$id", params: { id: "t" } });
    expect(resolveAction(h("player", "p"), { hasFlyTo: false })).toMatchObject({ to: "/discover/player/$id", params: { id: "p" } });
    expect(resolveAction(h("country", "TR"), { hasFlyTo: false })).toMatchObject({ to: "/country/$iso2", params: { iso2: "tr" } });
    expect(resolveAction(h("moment", "m"), { hasFlyTo: false })).toMatchObject({ to: "/discover/moments" });
    expect(resolveAction(h("am_team", "a"), { hasFlyTo: false })).toMatchObject({ to: "/play/teams/$id" });
  });
});

describe("discover helpers", () => {
  it("season labels and look-alike folding", () => {
    expect(seasonLabel(2024)).toBe("2024/25");
    expect(seasonLabel(1999)).toBe("1999/00");
    expect(displayName("Αrda Güler")).toBe("Arda Güler");
    const greek = "Γιώργος";
    expect(displayName(greek)).toBe(greek);
  });
});
