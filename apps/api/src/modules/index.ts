import type { FastifyInstance } from "fastify";
import type { Deps } from "../lib/deps.ts";
import auth from "./auth/routes.ts";
import live from "./live/routes.ts";
import dev from "./dev/routes.ts";
import reference from "./reference/routes.ts";
import discover from "./discover/routes.ts";
import search from "./search/routes.ts";
import sim from "./sim/routes.ts";
import play from "./play/routes.ts";
import owner from "./owner/routes.ts";
import extras from "./extras/routes.ts";
import { playJobs } from "./play/jobs.ts";
import groups from "./groups/routes.ts";
import cups from "./cups/routes.ts";
import matchRatings from "./games/match-ratings.ts";
import gameStats from "./games/stats.ts";
import gameNeeds from "./games/needs.ts";
import liveScore from "./games/live-score.ts";
import rsvp from "./games/rsvp.ts";
import groupLeague from "./groups/league.ts";
import games from "./games/routes.ts";
import people from "./games/people.ts";
import { gamesJobs } from "./games/jobs.ts";
import admin from "./admin/routes.ts";
import places from "./places/routes.ts";
import follows from "./social/follows.ts";
import clips from "./social/clips.ts";
import notificationRoutes from "./notifications/routes.ts";
import chat, { chatJobs } from "./chat/routes.ts";
import share from "./share/routes.ts";
import media from "./media/routes.ts";

export type Module = (app: FastifyInstance, deps: Deps) => Promise<void>;
export type Job = { name: string; everyMs: number; run: (deps: Deps) => Promise<void> };

/** Each workstream owns its module folder; this list is the only shared touch point. */
export const modules: Module[] = [auth, live, dev, reference, search, discover, sim, play, owner, groups, games, people, extras, cups, matchRatings, gameStats, gameNeeds, liveScore, rsvp, groupLeague, places, follows, clips, notificationRoutes, chat, share, media, admin];
export const jobs: Job[] = [...playJobs, ...gamesJobs, ...chatJobs];
