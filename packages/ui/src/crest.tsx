import { useState } from "react";
import { cx, hash32, initials } from "./util.ts";

export { hash32 } from "./util.ts";

/**
 * Kit colours for generated avatars/crests: [fill, ink]. Fixed hex pairs (not theme tokens) so a crest looks the
 * same in light and dark mode, like a real badge. Every pair is ≥ 4.5:1 (checked in crest.test.tsx).
 */
export const KIT_COLOURS: readonly [string, string][] = [
  ["#0F5B3A", "#FFFFFF"], // pitch green
  ["#C94A22", "#FFFFFF"], // kit orange
  ["#2B59C3", "#FFFFFF"], // blue
  ["#16181A", "#F5F2EA"], // black
  ["#F2C230", "#16181A"], // yellow
  ["#7A2E8E", "#FFFFFF"], // purple
  ["#B42318", "#FFFFFF"], // red
  ["#DCE9F5", "#16364F"], // sky
  ["#E9E3D3", "#3B2F1A"], // sand
  ["#1F6F78", "#FFFFFF"], // teal
];
const kit = (seed: string | number) => KIT_COLOURS[(typeof seed === "number" ? seed >>> 0 : hash32(seed)) % KIT_COLOURS.length]!;

/** Avatar: photo when given (and loads), otherwise initials on a kit colour derived from the name. */
export function Avatar({ name, src, size = 40, className, ring }: { name: string; src?: string | null; size?: number; className?: string; ring?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [bg, fg] = kit(name);
  const style = { width: size, height: size, fontSize: Math.max(11, size * 0.38) };
  const base = cx("inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold", ring && "ring-2 ring-surface", className);
  if (src && !failed) {
    return <img src={src} alt={name} width={size} height={size} onError={() => setFailed(true)} className={cx(base, "object-cover bg-surface-2")} style={style} />;
  }
  return (
    <span role="img" aria-label={name} className={base} style={{ ...style, background: bg, color: fg }}>
      <span aria-hidden>{initials(name)}</span>
    </span>
  );
}

/** v1 name: initials disc (decorative). */
export function Monogram({ name, size = 28, className }: { name: string; size?: number; className?: string }) {
  const [bg, fg] = kit(name);
  return (
    <span
      aria-hidden
      className={cx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", className)}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38), background: bg, color: fg }}
    >
      {initials(name)}
    </span>
  );
}

/** Overlapping avatars with a "+N" counter; the group is labelled (e.g. "8 players"). */
export function AvatarStack({ people, max = 4, size = 32, label }: { people: { name: string; src?: string | null }[]; max?: number; size?: number; label: string }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span role="group" aria-label={label} className="inline-flex items-center">
      {shown.map((p, i) => (
        <span key={`${p.name}-${i}`} className={cx(i > 0 && "-ms-2.5")} style={{ zIndex: shown.length - i }}>
          <Avatar name={p.name} src={p.src} size={size} ring />
        </span>
      ))}
      {extra > 0 && (
        <span
          aria-hidden
          data-testid="avatar-extra"
          className="-ms-2.5 inline-flex items-center justify-center rounded-full bg-surface-3 font-score font-bold text-ink ring-2 ring-surface"
          style={{ width: size, height: size, fontSize: size * 0.42 }}
        >
          +{extra}
        </span>
      )}
    </span>
  );
}

const SHIELD = "M16 1.5 28.5 5v10.2c0 7.6-5.4 13-12.5 15.3C8.9 28.2 3.5 22.8 3.5 15.2V5Z";

/** Generated crest: shield, kit colours, one of 4 patterns and a short code — for teams without a real logo. */
export function GeneratedCrest({ seed, code, size = 32, className }: { seed: number | string; code: string; size?: number; className?: string }) {
  const h = typeof seed === "number" ? seed >>> 0 : hash32(seed);
  const [a, ink] = KIT_COLOURS[h % KIT_COLOURS.length]!;
  const [b] = KIT_COLOURS[(Math.floor(h / 11) + 3) % KIT_COLOURS.length]!;
  const pattern = Math.floor(h / 7) % 4; // 0 plain, 1 sash, 2 halves, 3 hoop
  const id = `cr${h.toString(36)}${size}`;
  const label = code.toUpperCase().slice(0, 3);
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={cx("shrink-0", className)} role="img" aria-label={code}>
      <defs>
        <clipPath id={id}>
          <path d={SHIELD} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect width="32" height="32" fill={a} />
        {pattern === 1 && <path d="M-4 6 L10 -4 L40 26 L26 36 Z" fill={b} opacity="0.9" />}
        {pattern === 2 && <rect x="16" width="16" height="32" fill={b} opacity="0.9" />}
        {pattern === 3 && <rect y="20" width="32" height="5" fill={b} opacity="0.9" />}
      </g>
      <path d={SHIELD} fill="none" stroke="rgb(0 0 0 / 0.18)" strokeWidth="1" />
      {size >= 20 && (
        <text
          x="16"
          y="18.6"
          textAnchor="middle"
          fontSize={label.length > 2 ? 8.5 : 10}
          fontFamily="'Big Shoulders Display', 'Readex Pro', sans-serif"
          fontWeight="800"
          fill={pattern === 0 ? ink : "#FFFFFF"}
          stroke={pattern === 0 ? "none" : "rgb(0 0 0 / 0.35)"}
          strokeWidth={pattern === 0 ? 0 : 0.6}
          paintOrder="stroke"
        >
          {label}
        </text>
      )}
    </svg>
  );
}

/** Team crest: real logo when allowed and it loads; generated crest otherwise (also on image error). */
export function TeamCrest({ name, shortName, logoUrl, size = 28, useReal = true, className }: {
  name: string;
  shortName?: string;
  logoUrl?: string | null;
  size?: number;
  useReal?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const code = shortName || initials(name);
  if (useReal && logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={cx("shrink-0 object-contain", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  return <GeneratedCrest seed={name} code={code} size={size} className={className} />;
}

/** v1 name. */
export function Crest(props: { name: string; shortName: string; logoUrl?: string | null; size?: number; useReal?: boolean }) {
  return <TeamCrest {...props} size={props.size ?? 20} />;
}
