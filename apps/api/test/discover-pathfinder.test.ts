// Unit tests for the connect path finder on a small synthetic career graph (no DB).
import { describe, expect, it } from "vitest";
import {
  ConnectGraph,
  OPEN_END,
  toRange,
  type Endpoint,
  type SearchResult,
} from "../src/modules/discover/pathfinder.ts";

// players
const A = 0,
  B = 1,
  C = 2,
  D = 3,
  E = 4,
  F = 5,
  G = 6,
  H = 7,
  I = 8,
  C2 = 9,
  J = 10;
const notab = [50, 50, 50, 50, 2, 50, 50, 50, 50, 80, 50];
// clubs
const X = 0,
  Y = 1,
  Z = 2,
  W = 3,
  V = 4;
const clubNotab = [10, 10, 10, 5, 1];
const rows = [
  { player: A, club: X, start: 2010, end: 2014 },
  { player: B, club: X, start: 2014, end: 2016 }, // A left in summer 2014 when B arrived → not teammates
  { player: C, club: X, start: 2012, end: 2015 },
  { player: C2, club: X, start: 2013, end: 2015 }, // more notable alternative to C between A and B
  { player: C, club: Y, start: 2015, end: 2018 },
  { player: D, club: Y, start: 2017, end: 2020 },
  { player: F, club: Y, start: 2015, end: 2015 }, // single season 2015/16: overlaps C, not D
  { player: E, club: Z, start: 2000, end: 2005 },
  { player: D, club: Z, start: 2003, end: 2004 },
  { player: I, club: Z, start: 2001, end: 2002 }, // overlaps E only
  { player: H, club: W, start: 2019, end: null }, // open = current
  { player: D, club: W, start: 2020, end: null },
  { player: J, club: V, start: 1999, end: 2001 }, // isolated club
  { player: G, club: V, start: null, end: null }, // undated → ignored
];
const g = ConnectGraph.fromRows(notab, clubNotab, rows);
const p = (idx: number): Endpoint => ({ kind: "player", idx });
const club = (idx: number): Endpoint => ({ kind: "club", idx });
const opts = { maxHops: 6, floor: 0, alternatives: 2 };
const chain = (r: SearchResult, i = 0) => {
  if (!r.found) throw new Error(`no path: ${r.reason}`);
  return r.paths[i]!.nodes.map((n) => `${n.kind[0]}${n.idx}`).join(" ");
};

describe("toRange (half-open seasons)", () => {
  it("maps raw years", () => {
    expect(toRange(2004, 2021)).toEqual([2004, 2021]);
    expect(toRange(2015, 2015)).toEqual([2015, 2016]);
    expect(toRange(2023, null)).toEqual([2023, OPEN_END]);
    expect(toRange(null, 2010)).toBeNull();
    expect(toRange(2012, 2010)).toBeNull();
  });
});

describe("ConnectGraph.find", () => {
  it("needs overlapping seasons, a shared club alone is not enough", () => {
    const r = g.find(p(A), p(B), opts);
    expect(r.found && r.hops).toBe(2);
    // A and B were both at X but never together; the chain goes through a player who overlapped both
    expect(chain(r)).toMatch(/^p0 p(2|9) p1$/);
  });

  it("ties: the more notable intermediate wins, the other is an alternative", () => {
    const r = g.find(p(A), p(B), opts);
    expect(chain(r)).toBe("p0 p9 p1");
    expect(r.found && r.paths.length).toBe(2);
    expect(chain(r, 1)).toBe("p0 p2 p1");
    if (r.found)
      expect(r.paths[0]!.links).toEqual([
        { club: X, from: 2013, to: 2014 },
        { club: X, from: 2014, to: 2015 },
      ]);
  });

  it("multi-club chain with years of each shared spell", () => {
    const r = g.find(p(A), p(D), opts);
    expect(r.found && r.hops).toBe(2);
    expect(chain(r)).toBe("p0 p2 p3");
    if (r.found)
      expect(r.paths[0]!.links).toEqual([
        { club: X, from: 2012, to: 2014 },
        { club: Y, from: 2017, to: 2018 },
      ]);
  });

  it("single-season stints cover one season only", () => {
    expect(chain(g.find(p(F), p(C), opts))).toBe("p5 p2");
    const r = g.find(p(F), p(D), opts); // F 2015/16 at Y, D from 2017 → via C
    expect(chain(r)).toBe("p5 p2 p3");
  });

  it("open (current) stints overlap", () => {
    const r = g.find(p(H), p(D), opts);
    expect(chain(r)).toBe("p7 p3");
    if (r.found) expect(r.paths[0]!.links[0]).toEqual({ club: W, from: 2020, to: OPEN_END });
  });

  it("respects maxHops", () => {
    const r = g.find(p(A), p(D), { ...opts, maxHops: 1 });
    expect(r).toMatchObject({ found: false, reason: "no_path_within_max_hops" });
    expect(g.find(p(A), p(D), { ...opts, maxHops: 2 }).found).toBe(true);
  });

  it("notability floor applies to intermediates only", () => {
    // I ↔ D only through E (notability 2)
    expect(chain(g.find(p(I), p(D), opts))).toBe("p8 p4 p3");
    expect(g.find(p(I), p(D), { ...opts, floor: 10 })).toMatchObject({
      found: false,
      reason: "no_path_within_max_hops",
    });
    // a low-notability endpoint is always allowed
    expect(chain(g.find(p(E), p(D), { ...opts, floor: 10 }))).toBe("p4 p3");
    expect(chain(g.find(p(D), p(E), { ...opts, floor: 10 }))).toBe("p3 p4");
  });

  it("no path / no data / same entity", () => {
    expect(g.find(p(A), p(J), opts)).toMatchObject({ found: false, reason: "no_path_within_max_hops" });
    expect(g.find(p(A), p(G), opts)).toMatchObject({ found: false, reason: "no_career_data" });
    expect(g.find(p(A), p(A), opts)).toMatchObject({ found: false, reason: "same_entity" });
    expect(g.find(club(X), club(X), opts)).toMatchObject({ found: false, reason: "same_entity" });
  });

  it("club endpoints link to everyone who played there", () => {
    const r = g.find(club(X), p(D), opts);
    expect(r.found && r.hops).toBe(2);
    expect(chain(r)).toBe("c0 p2 p3");
    if (r.found) expect(r.paths[0]!.links.map((l) => l.club)).toEqual([X, Y]);
    // club → club through one player who played for both
    expect(chain(g.find(club(X), club(Y), opts))).toBe("c0 p2 c1");
    expect(chain(g.find(p(D), club(W), opts))).toBe("p3 c3");
  });

  it("is symmetric in hop count", () => {
    for (const [a, b] of [
      [A, D],
      [I, H],
      [F, B],
    ] as const) {
      const ab = g.find(p(a), p(b), opts);
      const ba = g.find(p(b), p(a), opts);
      expect(ab.found && ab.hops).toBe(ba.found && ba.hops);
    }
  });
});
