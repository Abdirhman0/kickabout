import type { ReactNode } from "react";
import { LazyMotion, MotionConfig } from "motion/react";

const loadFeatures = () => import("./motion-features.ts").then((r) => r.default);

/**
 * Wrap the app once: Motion features load lazily (kept out of the entry chunk) and every animation honours the
 * OS "reduce motion" setting (transforms are skipped, opacity fades stay).
 */
export function KitProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
