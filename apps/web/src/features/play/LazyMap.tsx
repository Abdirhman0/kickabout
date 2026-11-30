// MapLibre (~1 MB) is only fetched when a map is actually on screen, so /play, /owner and the pitch sheet load without
// it (PLAN §16 Phase 11 performance pass: Lighthouse ≥ 85 on /play).
import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import type { PlayMap as PlayMapImpl, MapTheme } from "./map.tsx";

export type { MapPin } from "./map.tsx";

const Impl = lazy(() => import("./map.tsx").then((m) => ({ default: m.PlayMap })));

function resolved(): MapTheme {
  if (typeof document === "undefined") return "light";
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "dark" || t === "light") return t;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Follows the theme toggle and the OS setting without importing MapLibre. */
export function useResolvedTheme(): MapTheme {
  const [theme, setTheme] = useState<MapTheme>(resolved);
  useEffect(() => {
    const on = () => setTheme(resolved());
    const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(on) : null;
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener("change", on);
    return () => {
      mo?.disconnect();
      mq?.removeEventListener("change", on);
    };
  }, []);
  return theme;
}

export function PlayMap(props: Omit<ComponentProps<typeof PlayMapImpl>, "theme">) {
  const theme = useResolvedTheme();
  return (
    <Suspense fallback={<div className={props.className} role="status" aria-label={props.ariaLabel} data-testid="play-map-loading" />}>
      <Impl key={theme} {...props} theme={theme} />
    </Suspense>
  );
}
