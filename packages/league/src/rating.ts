import type { Rating } from "./types.ts";

/** Change the weights here only. */
export const RATING_WEIGHTS = { self: 0.2, teammates: 0.8 } as const;

export type FinalRating = {
  value: number; // 1.0–10.0, one decimal
  source: "combined" | "teammates" | "self" | "mock";
  selfValue: number | null;
  teammateAverage: number | null;
  teammateCount: number;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Final match rating for one player.
 * - mock ratings (Phase 1, raterId "mock") are used as-is (averaged if several);
 * - with self + teammates: 20% self, 80% teammates' average;
 * - teammates only: their average;  self only: the self-rating, flagged `source: "self"` (UI shows a "self" label).
 */
export function computeFinalRating(ratings: Pick<Rating, "raterId" | "value" | "isSelfRating">[], weights = RATING_WEIGHTS): FinalRating | null {
  if (!ratings.length) return null;
  const mock = ratings.filter((r) => r.raterId === "mock");
  const self = ratings.find((r) => r.isSelfRating);
  const mates = ratings.filter((r) => !r.isSelfRating && r.raterId !== "mock");
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const teammateAverage = mates.length ? avg(mates.map((r) => r.value)) : null;
  const selfValue = self ? self.value : null;
  if (teammateAverage !== null && selfValue !== null) {
    return { value: round1(weights.self * selfValue + weights.teammates * teammateAverage), source: "combined", selfValue, teammateAverage: round1(teammateAverage), teammateCount: mates.length };
  }
  if (teammateAverage !== null) return { value: round1(teammateAverage), source: "teammates", selfValue: null, teammateAverage: round1(teammateAverage), teammateCount: mates.length };
  if (selfValue !== null) return { value: round1(selfValue), source: "self", selfValue, teammateAverage: null, teammateCount: 0 };
  return { value: round1(avg(mock.map((r) => r.value))), source: "mock", selfValue: null, teammateAverage: null, teammateCount: 0 };
}

/** Badge colour band for a rating (UI maps bands to tokens). */
export type RatingBand = "poor" | "ok" | "good" | "great";
export function ratingBand(value: number): RatingBand {
  if (value < 6) return "poor"; // red
  if (value < 7) return "ok"; // orange
  if (value < 9) return "good"; // green
  return "great"; // blue
}
