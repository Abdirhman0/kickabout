import type { ReactNode } from "react";

/**
 * Vertical football pitch (own goal at the bottom). Children are positioned with pitch coords:
 * x 0–100 left→right, y 0 = own goal line → 100 = opponent's. Works for 6- and 7-a-side.
 * The pitch itself is not mirrored in RTL (a pitch has no reading direction).
 */
export function LineupPitch({ formation, children, label }: { formation: string; children: ReactNode; label: string }) {
  return (
    <div className="relative mx-auto aspect-[68/90] w-full max-w-md overflow-hidden rounded-2xl bg-pitch" dir="ltr" role="group" aria-label={label} data-testid="lineup-pitch">
      <svg aria-hidden viewBox="0 0 68 90" className="absolute inset-0 size-full" preserveAspectRatio="none">
        {Array.from({ length: 6 }, (_, i) => (
          <rect key={i} x="0" y={i * 15} width="68" height="7.5" fill="var(--color-pitch-line)" opacity="0.04" />
        ))}
        <g fill="none" stroke="var(--color-pitch-line)" strokeWidth="0.35" opacity="0.55">
          <rect x="2" y="2" width="64" height="86" />
          <line x1="2" y1="45" x2="66" y2="45" />
          <circle cx="34" cy="45" r="7" />
          <rect x="18" y="2" width="32" height="12" />
          <rect x="18" y="76" width="32" height="12" />
          <rect x="27" y="2" width="14" height="4.5" />
          <rect x="27" y="83.5" width="14" height="4.5" />
        </g>
      </svg>
      {children}
      <span className="absolute bottom-2 end-3 rounded bg-black/35 px-1.5 py-0.5 font-display text-sm font-bold tabular-nums text-white" data-testid="formation">
        {formation}
      </span>
    </div>
  );
}

/** Absolutely positions a child at pitch coords. */
export function PitchSpot({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${x}%`, top: `${100 - y}%` }}>
      {children}
    </div>
  );
}
