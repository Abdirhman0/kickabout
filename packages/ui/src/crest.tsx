import { colors } from "@pw/design-tokens";
import { cx } from "./primitives.tsx";

/** Deterministic hash → [0, 2^32). */
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const PALETTE = [colors["turf"], colors["info"], colors["graph-league"], colors["goal"], colors["warn"], colors["text-md"]];

/** Monogram disc — used for players, coaches and users (no photos, §15). */
export function Monogram({ name, size = 28, className }: { name: string; size?: number; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
  const c = PALETTE[hash32(name) % PALETTE.length]!;
  return (
    <span
      aria-hidden
      className={cx("inline-flex shrink-0 items-center justify-center rounded-full border font-display", className)}
      style={{ width: size, height: size, fontSize: size * 0.42, color: c, borderColor: c, background: colors["bg-2"] }}
    >
      {initials || "?"}
    </span>
  );
}

/** Generated crest: shield + 2 token colours + short code (amateur teams, or when real crests are off). */
export function GeneratedCrest({ seed, code, size = 32, className }: { seed: number | string; code: string; size?: number; className?: string }) {
  const h = typeof seed === "number" ? seed >>> 0 : hash32(seed);
  const a = PALETTE[h % PALETTE.length]!;
  const b = PALETTE[(Math.floor(h / 7) + 1) % PALETTE.length]!;
  const pattern = h % 3; // 0 = split, 1 = band, 2 = plain
  const id = `cr${h.toString(36)}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} role="img" aria-label={code}>
      <defs>
        <clipPath id={id}>
          <path d="M16 1 L29 5 V15 C29 23 23 28.5 16 31 C9 28.5 3 23 3 15 V5 Z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect width="32" height="32" fill={colors["bg-2"]} />
        {pattern === 0 && <rect x="16" width="16" height="32" fill={a} opacity="0.85" />}
        {pattern === 1 && <rect y="11" width="32" height="8" fill={a} opacity="0.85" />}
        {pattern === 2 && <rect width="32" height="32" fill={a} opacity="0.25" />}
      </g>
      <path d="M16 1 L29 5 V15 C29 23 23 28.5 16 31 C9 28.5 3 23 3 15 V5 Z" fill="none" stroke={b} strokeWidth="1.5" />
      <text x="16" y="19.5" textAnchor="middle" fontSize={code.length > 3 ? 7.5 : 9} fontFamily="Barlow Condensed, sans-serif" fontWeight="600" fill={colors["text-hi"]}>
        {code.toUpperCase().slice(0, 4)}
      </text>
    </svg>
  );
}

/** Team crest: real logo when allowed and available, generated crest otherwise. */
export function Crest({ name, shortName, logoUrl, size = 20, useReal = true }: { name: string; shortName: string; logoUrl?: string | null; size?: number; useReal?: boolean }) {
  if (useReal && logoUrl) {
    return <img src={logoUrl} alt="" width={size} height={size} loading="lazy" className="shrink-0 object-contain" style={{ width: size, height: size }} />;
  }
  return <GeneratedCrest seed={name} code={shortName} size={size} />;
}
