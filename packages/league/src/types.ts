// Amateur league data model (one league, 6/7-a-side). Mock data now; the same shapes move to the API later.

export type Position = "GK" | "DEF" | "MID" | "FWD";
export type MatchStatus = "finished" | "upcoming";
export type GoalType = "normal" | "penalty" | "own_goal";
export type SideSize = 6 | 7;

export type League = {
  id: string;
  name: string;
  /** Arabic / Turkish display names; falls back to `name`. */
  nameAr?: string;
  nameTr?: string;
  logo: string | null;
  season: string;
  sideSize: SideSize;
  /** Minutes per half (amateur 7s: 2 × 25). */
  halfMinutes: number;
};

export type Team = { id: string; name: string; shortName: string; logo: string | null; color: string; captainId: string };

export type Player = { id: string; name: string; number: number; position: Position; teamId: string; photo: string | null };

export type Match = {
  id: string;
  round: number;
  date: string; // ISO-8601 UTC kick-off
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number | null;
  awayScore: number | null;
  status: MatchStatus;
  highlightUrl: string; // "" → UI shows the placeholder video card
};

/** `teamId` = the team credited with the goal (for an own goal: the team that benefits). */
export type Goal = { id: string; matchId: string; scorerId: string; assisterId?: string; minute: number; type: GoalType; teamId: string };

export type LineupSlot = { playerId: string; x: number; y: number }; // pitch coords 0–100, y = 0 own goal line → 100 opponent's
export type LineupSub = { playerId: string; minuteIn: number; replacedPlayerId: string };
export type Lineup = { matchId: string; teamId: string; formation: string; starters: LineupSlot[]; subs: LineupSub[] };

/** One rating given to a player for one match. Phase 1: `raterId = "mock"`. */
export type Rating = { matchId: string; playerId: string; raterId: string; value: number; isSelfRating: boolean };

export type LeagueData = {
  league: League;
  teams: Team[];
  players: Player[];
  matches: Match[];
  goals: Goal[];
  lineups: Lineup[];
  ratings: Rating[];
};
