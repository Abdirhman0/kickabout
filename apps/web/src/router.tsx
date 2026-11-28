import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { RootLayout } from "./shell/RootLayout.tsx";
import { NotFound } from "./shell/NotFound.tsx";

const rootRoute = createRootRoute({ component: RootLayout, notFoundComponent: NotFound });
const parent = () => rootRoute;

const indexRoute = createRoute({
  getParentRoute: parent,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/live" });
  },
});

// ── Module A — Live World ────────────────────────────────────────────────────
export const liveSearch = z.object({ view: z.enum(["globe", "list"]).optional(), fixture: z.string().uuid().optional() });
const liveRoute = createRoute({
  getParentRoute: parent,
  path: "/live",
  validateSearch: (s: Record<string, unknown>) => liveSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/live/pages.tsx"), "LivePage"),
});
const followingRoute = createRoute({ getParentRoute: parent, path: "/following", component: lazyRouteComponent(() => import("./features/following/pages.tsx"), "FollowingPage") });
export const exploreSearch = z.object({ focus: z.string().optional(), season: z.coerce.number().int().optional() });
const exploreRoute = createRoute({
  getParentRoute: parent,
  path: "/explore",
  validateSearch: (s: Record<string, unknown>) => exploreSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/explore/pages.tsx"), "ExplorePage"),
});
const momentsRoute = createRoute({ getParentRoute: parent, path: "/explore/moments", component: lazyRouteComponent(() => import("./features/moments/pages.tsx"), "MomentsPage") });
const playerRoute = createRoute({ getParentRoute: parent, path: "/player/$id", component: lazyRouteComponent(() => import("./features/entities/pages.tsx"), "PlayerPage") });
const teamRoute = createRoute({ getParentRoute: parent, path: "/team/$id", component: lazyRouteComponent(() => import("./features/entities/pages.tsx"), "TeamPage") });
const leagueRoute = createRoute({ getParentRoute: parent, path: "/league/$id", component: lazyRouteComponent(() => import("./features/entities/pages.tsx"), "LeaguePage") });
const countryRoute = createRoute({ getParentRoute: parent, path: "/country/$iso2", component: lazyRouteComponent(() => import("./features/entities/pages.tsx"), "CountryPage") });

// ── Module B — Play ──────────────────────────────────────────────────────────
const playRoute = createRoute({ getParentRoute: parent, path: "/play", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "PlayHomePage") });
const nearbyRoute = createRoute({ getParentRoute: parent, path: "/play/teams/nearby", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "NearbyTeamsPage") });
const amTeamRoute = createRoute({ getParentRoute: parent, path: "/play/teams/$id", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "AmTeamPage") });
const amMatchRoute = createRoute({ getParentRoute: parent, path: "/play/matches/$id", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "AmMatchPage") });
const openSlotsRoute = createRoute({ getParentRoute: parent, path: "/play/open-slots", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "OpenSlotsPage") });
export const pitchesSearch = z.object({ lat: z.coerce.number().optional(), lng: z.coerce.number().optional(), date: z.string().optional(), format: z.string().optional() });
const pitchesRoute = createRoute({
  getParentRoute: parent,
  path: "/play/pitches",
  validateSearch: (s: Record<string, unknown>) => pitchesSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "PitchesPage"),
});
const pitchRoute = createRoute({ getParentRoute: parent, path: "/play/pitches/$id", component: lazyRouteComponent(() => import("./features/play/pages.tsx"), "PitchPage") });
const ownerRoute = createRoute({ getParentRoute: parent, path: "/owner", component: lazyRouteComponent(() => import("./features/owner/pages.tsx"), "OwnerHomePage") });
const ownerSectionRoute = createRoute({ getParentRoute: parent, path: "/owner/pitches/$id/$section", component: lazyRouteComponent(() => import("./features/owner/pages.tsx"), "OwnerPitchPage") });

// ── Account ──────────────────────────────────────────────────────────────────
export const authSearch = z.object({ next: z.string().optional() });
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
const settingsRoute = createRoute({ getParentRoute: parent, path: "/settings", component: lazyRouteComponent(() => import("./features/auth/pages.tsx"), "SettingsPage") });

const routeTree = rootRoute.addChildren([
  indexRoute, liveRoute, followingRoute, exploreRoute, momentsRoute, playerRoute, teamRoute, leagueRoute, countryRoute,
  playRoute, nearbyRoute, amTeamRoute, amMatchRoute, openSlotsRoute, pitchesRoute, pitchRoute, ownerRoute, ownerSectionRoute,
  loginRoute, registerRoute, settingsRoute,
]);

export const router = createRouter({ routeTree, defaultPreload: "intent", scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
