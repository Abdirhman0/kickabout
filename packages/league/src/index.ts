import raw from "../data/league.json" with { type: "json" };
import type { LeagueData } from "./types.ts";

export * from "./types.ts";
export * from "./formations.ts";
export * from "./rating.ts";
export * from "./stats.ts";

/** The single mock league (Phase 1). Later this comes from the API with the same shape. */
export const leagueData = raw as LeagueData;
export * from "./table.ts";
