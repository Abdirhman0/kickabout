import { lazy, Suspense, useEffect } from "react";
import { Outlet } from "@tanstack/react-router";
import { usePalette, useDevPanel } from "../lib/stores.ts";
import { TopBar } from "./TopBar.tsx";
import { Toasts } from "./Toasts.tsx";

const CommandPalette = lazy(() => import("../features/search/CommandPalette.tsx").then((m) => ({ default: m.CommandPalette })));
const DevPanel = lazy(() => import("../features/dev/DevPanel.tsx").then((m) => ({ default: m.DevPanel })));
const DEV_TOOLS = String(import.meta.env.VITE_DEV_TOOLS ?? "false") === "true";

export function RootLayout() {
  const { open, toggle } = usePalette();
  const devOpen = useDevPanel((s) => s.open);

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
    <div className="flex flex-col h-screen min-h-0 bg-bg-0 text-text-hi">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:bg-bg-1 focus:p-2">
        Skip to content
      </a>
      <TopBar />
      <main id="main" className="flex-1 min-h-0 overflow-auto relative">
        <Outlet />
      </main>
      <Suspense fallback={null}>
        {open && <CommandPalette />}
        {DEV_TOOLS && devOpen && <DevPanel />}
      </Suspense>
      <Toasts />
    </div>
  );
}
