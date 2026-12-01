import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from "@tanstack/react-router";
import { RootLayout } from "./shell/RootLayout.tsx";
import { NotFound } from "./shell/NotFound.tsx";
import { homePath, useFirstRun } from "./lib/firstRun.ts";
import { parseDiscoverSearch } from "./features/discover/feed.ts";

const DEV_TOOLS = String(import.meta.env.VITE_DEV_TOOLS ?? "false") === "true";

const rootRoute = createRootRoute({ component: RootLayout, notFoundComponent: NotFound });
const parent = () => rootRoute;

// URL search parsers — hand-written (no zod in the initial bundle); invalid values are dropped, never thrown.
type Raw = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : typeof v === "number" ? String(v) : undefined);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const parser = <T,>(fn: (s: Raw) => T) => ({ parse: fn });
/** Drops undefined keys so TanStack Router doesn't write `?key=` for absent values. */
const clean = <T extends Record<string, unknown>>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
/** Same-origin path only (open-redirect guard). */
const safeNext = (v: unknown) => {
  const n = str(v);
  return n && n.startsWith("/") && !n.startsWith("//") ? n : undefined;
};

/** First visit of the home tabs goes through the welcome flow once (deep links are never interrupted). */
const firstRunGate = (path?: string) => {
  if (!useFirstRun.getState().onboarded) throw redirect({ to: "/welcome", search: path ? { next: path } : {} });
};

// ── Home & first run ─────────────────────────────────────────────────────────
const indexRoute = createRoute({
  getParentRoute: parent,
  path: "/",
  beforeLoad: () => {
    firstRunGate();
    throw redirect({ to: homePath() });
  },
});
export const welcomeSearch = parser((s) => {
  const step = num(s.step);
  return clean({ next: safeNext(s.next), step: step === 0 || step === 1 || step === 2 ? step : undefined }) as { next?: string; step?: 0 | 1 | 2 };
});
const welcomeRoute = createRoute({
  getParentRoute: parent,
  path: "/welcome",
  validateSearch: (s: Record<string, unknown>) => welcomeSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/onboarding/WelcomePage.tsx"), "WelcomePage"),
});

// ── Play (home) ──────────────────────────────────────────────────────────────
const playRoute = createRoute({
  getParentRoute: parent,
  path: "/play",
  beforeLoad: () => firstRunGate("/play"),
  component: lazyRouteComponent(() => import("./features/play/HomePage.tsx"), "PlayHomePage"),
});
const gameNewRoute = createRoute({ getParentRoute: parent, path: "/play/games/new", validateSearch: (s: Record<string, unknown>) => (typeof s.place === "string" ? { place: s.place } : {}) as { place?: string }, component: lazyRouteComponent(() => import("./features/play/CreateGamePage.tsx"), "CreateGamePage") });
const gameRoute = createRoute({ getParentRoute: parent, path: "/play/games/$id", component: lazyRouteComponent(() => import("./features/play/GamePage.tsx"), "GamePage") });
const groupRoute = createRoute({ getParentRoute: parent, path: "/play/groups/$id", component: lazyRouteComponent(() => import("./features/play/GroupPage.tsx"), "GroupPage") });
const groupJoinRoute = createRoute({ getParentRoute: parent, path: "/play/groups/join/$code", component: lazyRouteComponent(() => import("./features/play/GroupPage.tsx"), "JoinGroupPage") });
const inviteRoute = createRoute({ getParentRoute: parent, path: "/i/$code", component: lazyRouteComponent(() => import("./features/play/share.tsx"), "InvitePage") });
const peopleRoute = createRoute({ getParentRoute: parent, path: "/play/people", component: lazyRouteComponent(() => import("./features/play/PeoplePage.tsx"), "PeoplePage") });
const playPlayerRoute = createRoute({ getParentRoute: parent, path: "/play/players/$id", component: lazyRouteComponent(() => import("./features/play/PlayerProfilePage.tsx"), "PlayerProfilePage") });
const amLeagueRoute = createRoute({
  getParentRoute: parent,
  path: "/play/league",
  validateSearch: (s: Record<string, unknown>) => (typeof s.tab === "string" ? { tab: s.tab } : {}) as { tab?: string },
  component: lazyRouteComponent(() => import("./features/league/LeaguePage.tsx"), "LeaguePage"),
});
const amLeaguePlayerRoute = createRoute({ getParentRoute: parent, path: "/play/league/players/$id", component: lazyRouteComponent(() => import("./features/league/PlayerPage.tsx"), "LeaguePlayerPage") });
const amLeagueMatchRoute = createRoute({ getParentRoute: parent, path: "/play/league/matches/$id", component: lazyRouteComponent(() => import("./features/league/MatchPage.tsx"), "LeagueMatchPage") });
const cupsRoute = createRoute({ getParentRoute: parent, path: "/play/cups", component: lazyRouteComponent(() => import("./features/play/CupsPage.tsx"), "CupsPage") });
const clubRoute = createRoute({ getParentRoute: parent, path: "/play/club", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "ClubPage") });
const nearbyRoute = createRoute({ getParentRoute: parent, path: "/play/teams/nearby", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "NearbyTeamsPage") });
const amTeamRoute = createRoute({ getParentRoute: parent, path: "/play/teams/$id", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "AmTeamPage") });
const amMatchRoute = createRoute({ getParentRoute: parent, path: "/play/matches/$id", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "AmMatchPage") });
const openSlotsRoute = createRoute({ getParentRoute: parent, path: "/play/open-slots", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "OpenSlotsPage") });
export const pitchesSearch = parser(
  (s) => clean({ lat: num(s.lat), lng: num(s.lng), date: str(s.date), format: str(s.format) }) as { lat?: number; lng?: number; date?: string; format?: string },
);
const pitchesRoute = createRoute({
  getParentRoute: parent,
  path: "/play/pitches",
  validateSearch: (s: Record<string, unknown>) => pitchesSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "PitchesPage"),
});
const pitchRoute = createRoute({ getParentRoute: parent, path: "/play/pitches/$id", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "PitchPage") });
const ownerRoute = createRoute({ getParentRoute: parent, path: "/owner", component: lazyRouteComponent(() => import("./features/owner/pages.tsx"), "OwnerHomePage") });
const ownerSectionRoute = createRoute({ getParentRoute: parent, path: "/owner/pitches/$id/$section", component: lazyRouteComponent(() => import("./features/owner/pages.tsx"), "OwnerPitchPage") });

// ── Matches (pro football) ───────────────────────────────────────────────────
/** `view`: competition | timeline | mine | globe (v1 "list" → competition; absent = the user's primary view); `date`: YYYY-MM-DD; `fixture`: open sheet. */
type MatchesView = "competition" | "timeline" | "mine" | "globe";
export const matchesSearch = parser((s) => {
  const v = s.view === "list" ? "competition" : s.view;
  const view = v === "competition" || v === "timeline" || v === "mine" || v === "globe" ? (v as MatchesView) : undefined;
  const f = str(s.fixture);
  const d = str(s.date);
  return clean({ view, fixture: f && UUID.test(f) ? f : undefined, date: d && DAY.test(d) ? d : undefined }) as {
    view?: MatchesView;
    fixture?: string;
    date?: string;
  };
});
/** v1 name, kept for imports. */
export const liveSearch = matchesSearch;
const matchesRoute = createRoute({
  getParentRoute: parent,
  path: "/matches",
  validateSearch: (s: Record<string, unknown>) => matchesSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/matches/MatchesPage.tsx"), "MatchesPage"),
});
const matchRoute = createRoute({
  getParentRoute: parent,
  path: "/matches/$id",
  beforeLoad: ({ params }) => {
    if (!UUID.test(params.id)) throw redirect({ to: "/matches" });
  },
  component: lazyRouteComponent(() => import("./features/matches/MatchesPage.tsx"), "MatchRoutePage"),
});
const liveRoute = createRoute({
  getParentRoute: parent,
  path: "/live",
  validateSearch: (s: Record<string, unknown>) => matchesSearch.parse(s),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/matches", search, replace: true });
  },
});
// Following moved into Matches → "My matches" (and the You tab)
const followingRoute = createRoute({ getParentRoute: parent, path: "/following", beforeLoad: () => { throw redirect({ to: "/matches", search: { view: "mine" }, replace: true }); } });

// ── Discover ─────────────────────────────────────────────────────────────────
/** `from` / `to`: player or club uuids; `hops`: max chain length 1–8 (default 6, dropped from the URL). */
export const connectSearch = parser((s) => {
  const f = str(s.from);
  const t = str(s.to);
  const h = num(s.hops);
  return clean({
    from: f && UUID.test(f) ? f : undefined,
    to: t && UUID.test(t) ? t : undefined,
    hops: h !== undefined && Number.isInteger(h) && h >= 1 && h <= 8 && h !== 6 ? h : undefined,
  }) as { from?: string; to?: string; hops?: number };
});
export const teamSearch = parser((s) => {
  const season = num(s.season);
  return clean({ season: season !== undefined && Number.isInteger(season) && season > 1850 && season < 2100 ? season : undefined }) as { season?: number };
});
const discoverRoute = createRoute({ getParentRoute: parent, path: "/discover", component: lazyRouteComponent(() => import("./features/discover/DiscoverHome.tsx"), "DiscoverHome") });
const discoverSearchRoute = createRoute({
  getParentRoute: parent,
  path: "/discover/search",
  validateSearch: (s: Record<string, unknown>) => parseDiscoverSearch(s),
  component: lazyRouteComponent(() => import("./features/discover/SearchPage.tsx"), "DiscoverSearchPage"),
});
const connectRoute = createRoute({
  getParentRoute: parent,
  path: "/discover/connect",
  validateSearch: (s: Record<string, unknown>) => connectSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/discover/ConnectPage.tsx"), "ConnectPage"),
});
const discoverMomentsRoute = createRoute({ getParentRoute: parent, path: "/discover/moments", component: lazyRouteComponent(() => import("./features/moments/pages.tsx"), "MomentsPage") });
const discoverPlayerRoute = createRoute({ getParentRoute: parent, path: "/discover/player/$id", component: lazyRouteComponent(() => import("./features/discover/PlayerProfile.tsx"), "PlayerProfilePage") });
const discoverTeamRoute = createRoute({
  getParentRoute: parent,
  path: "/discover/team/$id",
  validateSearch: (s: Record<string, unknown>) => teamSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/discover/ClubProfile.tsx"), "ClubProfilePage"),
});
const leagueRoute = createRoute({ getParentRoute: parent, path: "/league/$id", component: lazyRouteComponent(() => import("./features/entities/pages.tsx"), "LeaguePage") });
const countryRoute = createRoute({ getParentRoute: parent, path: "/country/$iso2", component: lazyRouteComponent(() => import("./features/entities/pages.tsx"), "CountryPage") });
// v1 paths → v2 (the world-graph Explore page is gone; every old Explore link lands on Discover)
const exploreRoute = createRoute({ getParentRoute: parent, path: "/explore", beforeLoad: () => { throw redirect({ to: "/discover", replace: true }); } });
const graphRoute = createRoute({ getParentRoute: parent, path: "/discover/graph", beforeLoad: () => { throw redirect({ to: "/discover", replace: true }); } });
const momentsRoute = createRoute({ getParentRoute: parent, path: "/explore/moments", beforeLoad: () => { throw redirect({ to: "/discover/moments", replace: true }); } });
const playerRoute = createRoute({ getParentRoute: parent, path: "/player/$id", beforeLoad: ({ params }) => { throw redirect({ to: "/discover/player/$id", params, replace: true }); } });
const teamRoute = createRoute({ getParentRoute: parent, path: "/team/$id", beforeLoad: ({ params }) => { throw redirect({ to: "/discover/team/$id", params, replace: true }); } });

// ── You & account ────────────────────────────────────────────────────────────
const youRoute = createRoute({ getParentRoute: parent, path: "/you", component: lazyRouteComponent(() => import("./features/auth/pages.tsx"), "YouPage") });
const notificationsRoute = createRoute({ getParentRoute: parent, path: "/you/notifications", component: lazyRouteComponent(() => import("./features/notifications/NotificationsPage.tsx"), "NotificationsPage") });
const adminRoute = createRoute({ getParentRoute: parent, path: "/you/admin", component: lazyRouteComponent(() => import("./features/admin/AdminPage.tsx"), "AdminPage") });
const settingsRoute = createRoute({ getParentRoute: parent, path: "/settings", beforeLoad: () => { throw redirect({ to: "/you", hash: "settings", replace: true }); } });
export const authSearch = parser((s) => clean({ next: safeNext(s.next) }) as { next?: string });
const loginRoute = createRoute({
  getParentRoute: parent,
  path: "/auth/login",
  validateSearch: (s: Record<string, unknown>) => authSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/auth/pages.tsx"), "LoginPage"),
});
const registerRoute = createRoute({
  getParentRoute: parent,
  path: "/auth/register",
  validateSearch: (s: Record<string, unknown>) => authSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/auth/pages.tsx"), "RegisterPage"),
});

// ── Dev (showcase builds only) ───────────────────────────────────────────────
const uiKitRoute = createRoute({ getParentRoute: parent, path: "/dev/ui", component: lazyRouteComponent(() => import("./features/uikit/UiKitPage.tsx"), "UiKitPage") });

const routeTree = rootRoute.addChildren([
  indexRoute, welcomeRoute,
  playRoute, gameNewRoute, gameRoute, groupRoute, groupJoinRoute, inviteRoute, peopleRoute, playPlayerRoute, cupsRoute, amLeagueRoute, amLeagueMatchRoute, amLeaguePlayerRoute, clubRoute, nearbyRoute, amTeamRoute, amMatchRoute, openSlotsRoute, pitchesRoute, pitchRoute,
  ownerRoute, ownerSectionRoute,
  matchesRoute, matchRoute, liveRoute, followingRoute,
  discoverRoute, discoverSearchRoute, connectRoute, discoverMomentsRoute, graphRoute, discoverPlayerRoute, discoverTeamRoute, leagueRoute, countryRoute,
  exploreRoute, momentsRoute, playerRoute, teamRoute,
  youRoute, notificationsRoute, adminRoute, settingsRoute, loginRoute, registerRoute,
  ...(DEV_TOOLS ? [uiKitRoute] : []),
]);

/** Shown in the outlet while a route chunk loads, so the shell (top bar) paints immediately instead of waiting for it. */
function RoutePending() {
  return <div className="p-6" aria-busy="true" />;
}

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  scrollRestoration: true,
  defaultPendingComponent: RoutePending,
  defaultPendingMs: 0,
  defaultPendingMinMs: 0,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
