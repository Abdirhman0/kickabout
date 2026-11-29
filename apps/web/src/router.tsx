import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from "@tanstack/react-router";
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
// URL search parsers — hand-written (no zod in the initial bundle); invalid values are dropped, never thrown.
type Raw = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : typeof v === "number" ? String(v) : undefined);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const parser = <T,>(fn: (s: Raw) => T) => ({ parse: fn });
/** Drops undefined keys so TanStack Router doesn't write `?key=` for absent values. */
const clean = <T extends Record<string, unknown>>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const liveSearch = parser((s) => {
  const view = s.view === "globe" || s.view === "list" ? s.view : undefined;
  const f = str(s.fixture);
  return clean({ view, fixture: f && UUID.test(f) ? f : undefined }) as { view?: "globe" | "list"; fixture?: string };
});
const liveRoute = createRoute({
  getParentRoute: parent,
  path: "/live",
  validateSearch: (s: Record<string, unknown>) => liveSearch.parse(s),
  component: lazyRouteComponent(() => import("./features/live/pages.tsx"), "LivePage"),
});
const followingRoute = createRoute({ getParentRoute: parent, path: "/following", component: lazyRouteComponent(() => import("./features/following/pages.tsx"), "FollowingPage") });
export const exploreSearch = parser((s) => {
  const season = num(s.season);
  return clean({ focus: str(s.focus), season: season !== undefined && Number.isInteger(season) ? season : undefined }) as { focus?: string; season?: number };
});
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

// ── Account ──────────────────────────────────────────────────────────────────
export const authSearch = parser((s) => {
  const next = str(s.next);
  return clean({ next: next && next.startsWith("/") && !next.startsWith("//") ? next : undefined }) as { next?: string }; // same-origin paths only
});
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
