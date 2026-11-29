import { describe, expect, it } from "vitest";
import { EDGE_TYPES, type EdgeArrays } from "@pw/contracts";
import {
  UNREACHABLE, activeEdgeMask, bfsDistances, buildAdjacency, degree, ease, edgeOpacityFor, isEdgeActive, labelFor, nodeOpacities, opacityFor, sizeFactorFor, withAlpha,
} from "../src/features/explore/focus.ts";
import { itemValue, nextGroupValue, resolveAction } from "../src/features/search/palette.ts";

const T = (name: (typeof EDGE_TYPES)[number]) => EDGE_TYPES.indexOf(name);
const CUR = 2026;

/**
 * Nodes: 0 country TR, 1 league Süper Lig, 2 club Galatasaray, 3 club Fenerbahçe,
 * 4 player A (GS 2010–2014), 5 player B (GS 2015–open), 6 player C (FB 2012–2016, GS 2017–2019), 7 coach (GS 2022–open),
 * 8 isolated player (no edges).
 */
function fixture(): EdgeArrays {
  const rows: Array<[number, number, number, number, number]> = [
    [1, 0, T("IN_COUNTRY"), 0, 0],
    [2, 1, T("IN_LEAGUE"), 0, 0],
    [3, 1, T("IN_LEAGUE"), 0, 0],
    [2, 0, T("CLUB_COUNTRY"), 0, 0],
    [3, 0, T("CLUB_COUNTRY"), 0, 0],
    [4, 2, T("PLAYED_FOR"), 2010, 2014],
    [5, 2, T("PLAYED_FOR"), 2015, 0],
    [6, 3, T("PLAYED_FOR"), 2012, 2016],
    [6, 2, T("PLAYED_FOR"), 2017, 2019],
    [7, 2, T("COACHED"), 2022, 0],
  ];
  return {
    src: Uint32Array.from(rows.map((r) => r[0])),
    dst: Uint32Array.from(rows.map((r) => r[1])),
    type: Uint8Array.from(rows.map((r) => r[2])),
    start: Uint16Array.from(rows.map((r) => r[3])),
    end: Uint16Array.from(rows.map((r) => r[4])),
  };
}

describe("dimming levels (§10.4)", () => {
  it("opacity table d0 1.0, d1 0.85, d2 0.45, d≥3 0.08", () => {
    expect([0, 1, 2, 3, 4, UNREACHABLE].map(opacityFor)).toEqual([1, 0.85, 0.45, 0.08, 0.08, 0.08]);
    expect(sizeFactorFor(0)).toBe(1.6);
    expect(sizeFactorFor(1)).toBe(1);
    expect(labelFor(0)).toBe(true);
    expect(labelFor(1)).toBe(true);
    expect(labelFor(2)).toBe(false);
  });
  it("edges shown only if both ends ≥ 0.45, else 0.04", () => {
    expect(edgeOpacityFor(1, 0.85)).toBe(0.85);
    expect(edgeOpacityFor(0.85, 0.45)).toBe(0.45);
    expect(edgeOpacityFor(0.45, 0.08)).toBe(0.04);
    expect(edgeOpacityFor(0.08, 0.08)).toBe(0.04);
  });
  it("focus on a club dims non-neighbors per the table", () => {
    const e = fixture();
    const adj = buildAdjacency(9, e);
    const d = bfsDistances(adj, 9, 2);
    expect(d[2]).toBe(0);
    expect([d[1], d[0], d[4], d[5], d[6], d[7]]).toEqual([1, 1, 1, 1, 1, 1]);
    expect(d[3]).toBe(2); // Fenerbahçe via league/country/player C
    expect(d[8]).toBe(UNREACHABLE);
    const o = nodeOpacities(d, 9);
    expect(o[2]).toBe(1);
    expect(o[4]).toBeCloseTo(0.85);
    expect(o[3]).toBeCloseTo(0.45);
    expect(o[8]).toBeCloseTo(0.08);
    expect(nodeOpacities(null, 3)).toEqual(new Float32Array([1, 1, 1]));
    expect(degree(adj, 2)).toBe(6);
  });
  it("distance 3 nodes are dimmed to 0.08", () => {
    const e = fixture();
    const d = bfsDistances(buildAdjacency(9, e), 9, 4);
    // player A → GS (1) → league/country/B/C/coach (2) → FB (3)
    expect(d[3]).toBe(3);
    expect(opacityFor(d[3]!)).toBe(0.08);
  });
});

describe("season filter", () => {
  it("career edges need start ≤ season ≤ end (0 end = current); structural edges always active", () => {
    expect(isEdgeActive(T("PLAYED_FOR"), 2010, 2014, 2012, CUR)).toBe(true);
    expect(isEdgeActive(T("PLAYED_FOR"), 2010, 2014, 2015, CUR)).toBe(false);
    expect(isEdgeActive(T("PLAYED_FOR"), 2015, 0, 2026, CUR)).toBe(true);
    expect(isEdgeActive(T("PLAYED_FOR"), 0, 0, 2020, CUR)).toBe(false);
    expect(isEdgeActive(T("PLAYED_FOR"), 0, 0, null, CUR)).toBe(true);
    expect(isEdgeActive(T("IN_COUNTRY"), 0, 0, 1995, CUR)).toBe(true);
    expect(isEdgeActive(T("IN_LEAGUE"), 0, 0, 1995, CUR)).toBe(true);
    expect(isEdgeActive(T("IN_LEAGUE"), 2000, 2005, 1995, CUR)).toBe(false);
  });
  it("season change updates a club's neighbors", () => {
    const e = fixture();
    const at = (season: number | null) => bfsDistances(buildAdjacency(9, e, activeEdgeMask(e, season, CUR)), 9, 2);
    const s2012 = at(2012);
    expect(s2012[4]).toBe(1); // A at GS in 2012
    expect(s2012[5]).not.toBe(1); // B joined 2015
    expect(s2012[6]).toBe(3); // C at FB in 2012 → GS–league–FB–C
    expect(s2012[7]).toBe(UNREACHABLE); // coach from 2022, no other edges
    const s2018 = at(2018);
    expect(s2018[4]).not.toBe(1);
    expect(s2018[5]).toBe(1);
    expect(s2018[6]).toBe(1); // C moved to GS in 2017
    const s2024 = at(2024);
    expect(s2024[7]).toBe(1);
    expect(s2024[6]).toBe(UNREACHABLE);
  });
});

describe("helpers", () => {
  it("easing is monotone 0→1", () => {
    expect(ease(0)).toBeCloseTo(0, 3);
    expect(ease(1)).toBeCloseTo(1, 3);
    expect(ease(0.5)).toBeGreaterThan(0.5);
    expect(ease(0.3)).toBeLessThan(ease(0.6));
  });
  it("withAlpha", () => {
    expect(withAlpha("#2FBF71", 0.45)).toBe("rgba(47,191,113,0.45)");
  });
});

describe("palette", () => {
  const h = (type: "team" | "player" | "fixture" | "country" | "pitch" | "am_team" | "moment" | "coach", id = "x") => ({ id, type, name: id, subtitle: null, countryIso2: "TR", isLive: false, distanceKm: null });
  it("Tab cycles groups and wraps", () => {
    const groups = [
      { group: "teams" as const, hits: [h("team", "a"), h("team", "b")] },
      { group: "players" as const, hits: [h("player", "c")] },
    ];
    expect(nextGroupValue(groups, itemValue("teams", h("team", "b")))).toBe("players:player:c");
    expect(nextGroupValue(groups, "players:player:c")).toBe("teams:team:a");
    expect(nextGroupValue(groups, "teams:team:a", -1)).toBe("players:player:c");
  });
  it("actions: fly-to, live list, explore focus, entity pages, play routes", () => {
    const ctx = { inExplore: false, hasFocusGraph: false, hasFlyTo: false };
    expect(resolveAction(h("fixture", "f"), { ...ctx, hasFlyTo: true })).toEqual({ kind: "flyTo" });
    expect(resolveAction(h("fixture", "f"), ctx)).toEqual({ kind: "navigate", to: "/live", search: { fixture: "f" } });
    expect(resolveAction(h("team", "t"), { ...ctx, inExplore: true, hasFocusGraph: true })).toEqual({ kind: "focusGraph" });
    expect(resolveAction(h("team", "t"), ctx)).toMatchObject({ to: "/team/$id", params: { id: "t" } });
    expect(resolveAction(h("country", "TR"), ctx)).toMatchObject({ to: "/country/$iso2", params: { iso2: "tr" } });
    expect(resolveAction(h("pitch", "p"), { ...ctx, inExplore: true, hasFocusGraph: true })).toMatchObject({ to: "/play/pitches/$id" });
    expect(resolveAction(h("am_team", "a"), ctx)).toMatchObject({ to: "/play/teams/$id" });
    expect(resolveAction(h("moment", "m"), ctx)).toMatchObject({ to: "/explore/moments" });
  });
});
