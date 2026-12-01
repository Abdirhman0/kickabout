import { pgEnum } from "drizzle-orm/pg-core";

export const leagueKind = pgEnum("league_kind", ["league", "cup", "international"]);
export const playerPosition = pgEnum("player_position", ["GK", "DF", "MF", "FW", "UNK"]);
export const careerSource = pgEnum("career_source", ["wikidata", "provider"]);
export const xrefProvider = pgEnum("xref_provider", ["apifootball", "footballdata", "wikidata", "skillcorner", "metrica", "pff", "statsbomb", "espn", "thesportsdb"]);
export const xrefEntityType = pgEnum("xref_entity_type", ["team", "league", "player", "venue", "fixture"]);

export const fixtureSource = pgEnum("fixture_source", ["live", "replay", "historic"]);
export const fixtureStatus = pgEnum("fixture_status", [
  "NS", "1H", "HT", "2H", "ET", "BT", "P", "FT", "AET", "PEN", "SUSP", "INT", "PST", "CANC", "ABD", "AWD", "WO", "LIVE",
]);
export const geoPrecision = pgEnum("geo_precision", ["venue", "city", "country"]);
export const fixtureEventType = pgEnum("fixture_event_type", ["goal", "card", "subst", "var"]);
export const budgetPool = pgEnum("budget_pool", ["auto_reference", "auto_live", "manual"]);
export const showcaseStatus = pgEnum("showcase_status", ["scheduled", "active", "done", "cancelled"]);
export const replayKind = pgEnum("replay_kind", ["recorded", "historical"]);
export const replayStatus = pgEnum("replay_status", ["running", "stopped", "finished", "failed"]);

export const simProvider = pgEnum("sim_provider", ["skillcorner", "metrica", "pff", "statsbomb"]);
export const simMomentKind = pgEnum("sim_moment_kind", ["goal", "shot", "chance", "highlight", "freeze_frame"]);
export const teamSide = pgEnum("team_side", ["home", "away", "none"]);
export const simClipStatus = pgEnum("sim_clip_status", ["queued", "processing", "ready", "failed"]);

export const userLocale = pgEnum("user_locale", ["en", "tr", "ar"]);
export const userRole = pgEnum("user_role", ["player", "coach", "owner", "admin"]);
/** "Who can follow me": anyone, or only people who shared a finished game with me. */
export const followPrivacy = pgEnum("follow_privacy", ["everyone", "played_with"]);
export const followEntityType =pgEnum("follow_entity_type", ["team", "league", "player", "fixture"]);

export const matchFormat = pgEnum("match_format", ["F5", "F6", "F7", "F8", "F11"]);
export const memberRole = pgEnum("member_role", ["leader", "member"]);
export const joinRequestStatus = pgEnum("join_request_status", ["pending", "accepted", "declined", "cancelled"]);
export const challengeStatus = pgEnum("challenge_status", ["pending", "accepted", "declined", "cancelled", "expired"]);
export const amMatchStatus = pgEnum("am_match_status", ["awaiting_pitch", "confirmed", "cancelled", "completed"]);
export const availabilityStatus = pgEnum("availability_status", ["going", "not_going"]);
export const positionHint = pgEnum("position_hint", ["GK", "DF", "MF", "FW", "ANY"]);
export const openSlotStatus = pgEnum("open_slot_status", ["open", "filled", "closed"]);
export const slotApplicationStatus = pgEnum("slot_application_status", ["pending", "accepted", "declined", "withdrawn"]);

export const pitchSurface = pgEnum("pitch_surface", ["artificial", "grass", "indoor_hard"]);
export const blockReason = pgEnum("block_reason", ["phone_booking", "maintenance", "private_event", "other"]);
export const reservationStatus = pgEnum("reservation_status", [
  "requested", "confirmed", "declined", "cancelled", "expired", "no_show", "completed",
]);
export const recurringStatus = pgEnum("recurring_status", ["active", "paused", "ended"]);
