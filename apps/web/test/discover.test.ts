// Discover feed + full-screen search: URL state, result routing, league matching, recent searches, monthly leaders.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { render } from "@testing-library/react";
import { leagueData as d } from "@pw/league";
import {
  clearSearchRecent, foldKey, fromHit, hrefOf, leagueResults, nameMatches, parseDiscoverSearch, pushSearchRecent, readSearchRecent, RECENT_MAX,
  TAB_KINDS, type ResultItem,
} from "../src/features/discover/feed.ts";
import { FollowButton } from "../src/features/discover/FollowButton.tsx";
import { highlightMatches, monthlyLeaders } from "../src/features/league/DiscoverLeague.tsx";

const item = (id: string, kind: ResultItem["kind"] = "player"): ResultItem => ({ kind, id, name: `Name ${id}`, sub: null, iso2: null });

afterEach(() => {
  vi.restoreAllMocks();
  clearSearchRecent();
});

describe("search URL state", () => {
  it("keeps a valid tab and query, drops the default tab and junk", () => {
    expect(parseDiscoverSearch({ q: "salah", tab: "clubs" })).toEqual({ q: "salah", tab: "clubs" });
    expect(parseDiscoverSearch({ q: "  ", tab: "people" })).toEqual({});
    expect(parseDiscoverSearch({ tab: "nope", q: 42 })).toEqual({ q: "42" });
    expect(parseDiscoverSearch({ q: "x".repeat(500) }).q).toHaveLength(120);
  });
});

describe("results", () => {
  it("every kind opens a route; tabs cover every kind once", () => {
    expect(hrefOf({ kind: "player", id: "p" })).toEqual({ to: "/discover/player/$id", params: { id: "p" } });
    expect(hrefOf({ kind: "person", id: "u" })).toEqual({ to: "/play/players/$id", params: { id: "u" } });
    expect(hrefOf({ kind: "group", id: "g" })).toEqual({ to: "/play/groups/$id", params: { id: "g" } });
    expect(hrefOf({ kind: "lgPlayer", id: "l" })).toEqual({ to: "/play/league/players/$id", params: { id: "l" } });
    expect(hrefOf({ kind: "lgTeam", id: "t" }).to).toBe("/play/league");
    const all = Object.values(TAB_KINDS).flat();
    expect(new Set(all).size).toBe(all.length);
  });
  it("maps search hits and drops coaches", () => {
    const hit = { id: "1", name: "Galatasaray", subtitle: "Süper Lig", countryIso2: "TR", isLive: false, distanceKm: null };
    expect(fromHit({ ...hit, type: "team" })).toEqual({ kind: "team", id: "1", name: "Galatasaray", sub: "Süper Lig", iso2: "TR" });
    expect(fromHit({ ...hit, type: "am_team" })?.kind).toBe("amTeam");
    expect(fromHit({ ...hit, type: "coach" })).toBeNull();
  });
  it("matches names accent- and case-insensitively, by word starts", () => {
    expect(foldKey("Güler İ")).toBe("guler i");
    expect(nameMatches("Arda Güler", "guler")).toBe(true);
    expect(nameMatches("Bader Al-Mutawa", "bad mut")).toBe(true);
    expect(nameMatches("Bader Al-Mutawa", "xyz")).toBe(false);
    expect(nameMatches("Anyone", " ")).toBe(false);
  });
  it("finds amateur league players, teams and the league itself", () => {
    const p = d.players[0]!;
    const people = leagueResults(d, p.name.split(" ")[0]!, "people", d.league.name);
    expect(people.some((r) => r.kind === "lgPlayer" && r.id === p.id)).toBe(true);
    const tm = d.teams[0]!;
    expect(leagueResults(d, tm.name, "clubs", d.league.name)[0]).toMatchObject({ kind: "lgTeam", id: tm.id });
    expect(leagueResults(d, d.league.name, "leagues", "Shown name")).toEqual([{ kind: "lgLeague", id: d.league.id, name: "Shown name", sub: null, iso2: null }]);
    expect(leagueResults(d, p.name, "groups", "")).toEqual([]);
    expect(leagueResults(d, "a", "people", "")).toEqual([]);
  });
});

describe("recent searches", () => {
  it("newest first, de-duplicated, capped", () => {
    for (let i = 0; i < RECENT_MAX + 3; i++) pushSearchRecent(item(String(i)));
    pushSearchRecent(item("2"));
    const r = readSearchRecent();
    expect(r).toHaveLength(RECENT_MAX);
    expect(r[0]!.id).toBe("2");
    expect(r.filter((x) => x.id === "2")).toHaveLength(1);
    clearSearchRecent();
    expect(readSearchRecent()).toEqual([]);
  });
  it("ignores broken JSON and unknown entries", () => {
    localStorage.setItem("pw.discover.searchRecent", "{not json");
    expect(readSearchRecent()).toEqual([]);
    localStorage.setItem("pw.discover.searchRecent", JSON.stringify([{ kind: "alien", id: "1", name: "x" }, item("ok", "group")]));
    expect(readSearchRecent().map((x) => x.id)).toEqual(["ok"]);
  });
  it("never throws when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceeded");
    });
    expect(readSearchRecent()).toEqual([]);
    expect(pushSearchRecent(item("a"))).toEqual([item("a")]);
    expect(() => clearSearchRecent()).not.toThrow();
  });
});

describe("feed league sections", () => {
  it("highlights are finished matches, newest first", () => {
    const h = highlightMatches(d);
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((m) => m.status === "finished")).toBe(true);
    for (let i = 1; i < h.length; i++) expect(h[i - 1]!.date >= h[i]!.date).toBe(true);
  });
  it("top players this month: three sorted lists, empty before any match", () => {
    const last = d.matches.filter((m) => m.status === "finished").map((m) => m.date).sort().at(-1)!;
    const l = monthlyLeaders(d, new Date(Date.parse(last) + 86_400_000));
    expect(l.scorers.length).toBeGreaterThan(0);
    expect(l.rated.length).toBeGreaterThan(0);
    expect(l.games.length).toBeGreaterThan(0);
    for (const k of ["scorers", "rated", "games"] as const) for (let i = 1; i < l[k].length; i++) expect(l[k][i - 1]!.value).toBeGreaterThanOrEqual(l[k][i]!.value);
    expect(monthlyLeaders(d, new Date("2000-01-01"))).toEqual({ scorers: [], rated: [], games: [] });
  });
});

describe("FollowButton slot", () => {
  it("renders nothing until follow-people ships", () => {
    const { container } = render(createElement(FollowButton, { userId: "u1", displayName: "Badr" }));
    expect(container.innerHTML).toBe("");
  });
});
