import { lazy, Suspense, useEffect, useState } from "react";
import { OfflineBanner } from "./OfflineBanner.tsx";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CoachMark, useIsMobile } from "@pw/ui";
import { usePalette, useDevPanel } from "../lib/stores.ts";
import { useFirstRun } from "../lib/firstRun.ts";
import { TopBar, DEV_TOOLS } from "./TopBar.tsx";
import { TabBar } from "./nav.tsx";

const CommandPalette = lazy(() => import("../features/search/CommandPalette.tsx").then((m) => ({ default: m.CommandPalette })));
// Sonner + the realtime toast bridge load after first paint (kept out of the entry chunk)
const Toasts = lazy(() => import("./Toasts.tsx").then((m) => ({ default: m.Toasts })));
const DevPanel = lazy(() => import("../features/dev/DevPanel.tsx").then((m) => ({ default: m.DevPanel })));

/** Full-screen routes render without the app chrome. */
const BARE = /^\/welcome(\/|$)/;

/** One-time coach marks on the main tabs + search, right after the welcome flow (PLAN_V2 §1.5). */
function NavCoach() {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const { onboarded, coachSeen, dismissCoach, intent } = useFirstRun();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [step, setStep] = useState(0);
  const onHome = pathname === "/play" || pathname === "/matches";
  if (!onboarded || coachSeen || !onHome) return null;
  const first = intent === "follow" ? "matches" : "play";
  const second = first === "play" ? "matches" : "play";
  const steps = [
    { id: first, target: `[data-testid="${mobile ? "tabbar" : "tab"}-${first}"]` },
    { id: second, target: `[data-testid="${mobile ? "tabbar" : "tab"}-${second}"]` },
    { id: "search", target: '[data-testid="search-button"]' },
  ] as const;
  const cur = steps[step]!;
  const next = () => (step < steps.length - 1 ? setStep(step + 1) : dismissCoach());
  return (
    <CoachMark
      key={cur.id}
      open
      target={cur.target}
      title={t(`coach.${cur.id}.title`)}
      text={t(`coach.${cur.id}.text`)}
      step={t("coach.step", { n: step + 1, total: steps.length })}
      dismissLabel={step < steps.length - 1 ? t("actions.next") : t("actions.gotIt")}
      onDismiss={next}
      side={mobile && cur.id !== "search" ? "top" : "bottom"}
    />
  );
}

export function RootLayout() {
  const { t } = useTranslation();
  const { open, toggle } = usePalette();
  const devOpen = useDevPanel((s) => s.open);
  const mobile = useIsMobile();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const bare = BARE.test(pathname);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  return (
    <div className="flex h-[100dvh] min-h-0 flex-col bg-bg text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-ink focus:px-4 focus:py-2.5 focus:text-bg"
      >
        {t("skip")}
      </a>
      {!bare && <TopBar />}
      <OfflineBanner />
      <main id="main" className="relative min-h-0 flex-1 overflow-auto">
        <Outlet />
      </main>
      {!bare && mobile && <TabBar />}
      <Suspense fallback={null}>
        {open && <CommandPalette />}
        {DEV_TOOLS && devOpen && <DevPanel />}
      </Suspense>
      {!bare && <NavCoach />}
      <Suspense fallback={null}>
        <Toasts />
      </Suspense>
    </div>
  );
}
