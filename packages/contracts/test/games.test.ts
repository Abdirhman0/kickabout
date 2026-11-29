import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CreateGameBody, GAMES_NOTIFY, defaultMaxPlayers, defaultMinPlayers, deriveShortCode, hashSeed, splitTeams, type SplitPlayer } from "../src/index.ts";

const players: SplitPlayer[] = [
  { userId: "u01", position: "GK", level: 3 },
  { userId: "u02", position: "GK", level: 4 },
  { userId: "u03", position: "DF", level: 5 },
  { userId: "u04", position: "DF", level: 2 },
  { userId: "u05", position: "DF", level: null },
  { userId: "u06", position: "MF", level: 5 },
  { userId: "u07", position: "MF", level: 1 },
  { userId: "u08", position: "FW", level: 4 },
  { userId: "u09", position: "FW", level: 2 },
  { userId: "u10", position: "ANY", level: null },
  { userId: "u11", position: "ANY", level: 3 },
];

describe("splitTeams", () => {
  it("is deterministic for a seed and independent of input order", () => {
    const a = splitTeams(players, 7);
    const b = splitTeams([...players].reverse(), 7);
    expect(b).toEqual(a);
    expect(splitTeams(players, 7)).toEqual(a);
  });

  it("keeps sizes within 1, spreads goalkeepers and keeps levels close", () => {
    for (const seed of [1, 2, 3, 42, 99999]) {
      const r = splitTeams(players, seed);
      expect(r.A.length + r.B.length).toBe(players.length);
      expect(new Set([...r.A, ...r.B]).size).toBe(players.length);
      expect(Math.abs(r.A.length - r.B.length)).toBeLessThanOrEqual(1);
      expect(r.balance.A.positions.GK).toBe(1);
      expect(r.balance.B.positions.GK).toBe(1);
      expect(Math.abs(r.balance.A.positions.DF - r.balance.B.positions.DF)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.balance.A.level - r.balance.B.level)).toBeLessThanOrEqual(5);
    }
  });

  it("handles 0 and 1 players", () => {
    expect(splitTeams([], 1)).toMatchObject({ A: [], B: [] });
    const one = splitTeams([{ userId: "x", position: "ANY", level: null }], 1);
    expect(one.A.length + one.B.length).toBe(1);
  });
});

describe("games notifications", () => {
  it("every kind has en/tr/ar title + body in the play namespace", () => {
    for (const lng of ["en", "tr", "ar"]) {
      const play = JSON.parse(readFileSync(new URL(`../../i18n/locales/${lng}/play.json`, import.meta.url), "utf8")) as { notify: Record<string, { title?: string; body?: string }> };
      for (const key of Object.values(GAMES_NOTIFY)) {
        expect(play.notify[key]?.title, `${lng} ${key}`).toBeTruthy();
        expect(play.notify[key]?.body, `${lng} ${key}`).toBeTruthy();
      }
    }
  });
});

describe("game helpers", () => {
  it("defaults and codes", () => {
    expect(defaultMaxPlayers("F5")).toBe(10);
    expect(defaultMaxPlayers("F11")).toBe(22);
    expect(defaultMaxPlayers("any")).toBe(14);
    expect(defaultMinPlayers(10)).toBe(7);
    expect(defaultMinPlayers(2)).toBe(2);
    expect(deriveShortCode("Salmiya Beach Kickabout")).toBe("SBK");
    expect(deriveShortCode("Ballers")).toBe("BAL");
    expect(deriveShortCode("ملعب")).toBe("GRP");
    expect(hashSeed("abc")).toBe(hashSeed("abc"));
  });

  it("validates the place union and cost/currency", () => {
    const base = { startsAt: "2030-01-01T18:00:00Z", place: { kind: "custom", location: { lat: 29.34, lng: 48.09 }, name: "Salmiya Beach" } };
    expect(CreateGameBody.safeParse(base).success).toBe(true);
    expect(CreateGameBody.safeParse({ ...base, place: { kind: "pitch" } }).success).toBe(false);
    expect(CreateGameBody.safeParse({ ...base, costPerPlayerMinor: 500 }).success).toBe(false);
    expect(CreateGameBody.safeParse({ ...base, costPerPlayerMinor: 500, currency: "KWD" }).success).toBe(true);
    expect(CreateGameBody.safeParse({ ...base, timezone: "Mars/Olympus" }).success).toBe(false);
  });
});
