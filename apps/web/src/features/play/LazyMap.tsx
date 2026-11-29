// MapLibre (~1 MB) is only fetched when a map is actually on screen, so /play, /owner and the pitch sheet load without
// it (PLAN §16 Phase 11 performance pass: Lighthouse ≥ 85 on /play).
import { lazy, Suspense, type ComponentProps } from "react";
import type { PlayMap as PlayMapImpl } from "./map.tsx";

export type { MapPin } from "./map.tsx";

const Impl = lazy(() => import("./map.tsx").then((m) => ({ default: m.PlayMap })));

export function PlayMap(props: ComponentProps<typeof PlayMapImpl>) {
  return (
    <Suspense fallback={<div className={props.className} role="status" aria-label={props.ariaLabel} data-testid="play-map-loading" />}>
      <Impl {...props} />
    </Suspense>
  );
}
