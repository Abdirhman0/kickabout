import { useEffect, useRef, useState } from "react";
import type { FixtureSummary } from "@pw/contracts";
import { LIVE_STATUSES } from "@pw/contracts/consts";
import { Crest } from "./crest.tsx";
import { cx, LiveDot, ReplayBadge } from "./primitives.tsx";

/** Score digit that rolls (200 ms) when the value changes; fades only under reduced motion. */
function Digit({ value }: { value: number | null }) {
  const [prev, setPrev] = useState(value);
  const [rolling, setRolling] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (value !== prev) {
      setRolling(true);
      const t = setTimeout(() => {
        setPrev(value);
        setRolling(false);
      }, 200);
      return () => clearTimeout(t);
    }
  }, [value, prev]);
  return (
    <span className={cx("inline-block tabular-nums transition-[transform,opacity] duration-200 motion-reduce:transition-opacity", rolling && "-translate-y-1 opacity-0 motion-reduce:translate-y-0")}>
      {value ?? "–"}
    </span>
  );
}

export function clockLabel(f: Pick<FixtureSummary, "status" | "elapsed" | "kickoffUtc">, locale = "en"): string {
  if (f.status === "NS" || f.status === "PST") {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false, numberingSystem: "latn" }).format(new Date(f.kickoffUtc));
  }
  if (f.status === "HT" || f.status === "FT" || f.status === "AET" || f.status === "PEN" || f.status === "BT" || f.status === "P") return f.status;
  return f.elapsed != null ? `${f.elapsed}'` : f.status;
}

/**
 * The visual signature: [crest] HOM  2 — 1  AWY [crest] | 67'
 * Latin digits in every locale (sports convention); layout stays LTR inside RTL pages.
 */
export function Scorebug({
  fixture,
  size = "md",
  locale = "en",
  useRealCrests = true,
  replayLabel,
  className,
  goalFlash = false,
}: {
  fixture: FixtureSummary;
  size?: "sm" | "md" | "lg";
  locale?: string;
  useRealCrests?: boolean;
  replayLabel?: string;
  className?: string;
  goalFlash?: boolean;
}) {
  const live = LIVE_STATUSES.includes(fixture.status);
  const crest = size === "lg" ? 32 : size === "sm" ? 16 : 20;
  const scoreCls = size === "lg" ? "text-[48px]" : size === "sm" ? "text-[14px]" : "text-[20px]";
  const nameCls = size === "lg" ? "text-[24px]" : size === "sm" ? "text-[13px]" : "text-[16px]";
  return (
    <div
      dir="ltr"
      data-testid="scorebug"
      className={cx("inline-flex items-center gap-2 font-display uppercase tracking-[0.04em] text-text-hi", className)}
    >
      <Crest name={fixture.home.name} shortName={fixture.home.shortName} logoUrl={fixture.home.logoUrl} size={crest} useReal={useRealCrests} />
      <span className={nameCls}>{fixture.home.shortName}</span>
      <span className={cx("font-mono font-medium flex items-center gap-1.5 tabular-nums transition-colors duration-200", scoreCls, goalFlash && "text-goal")}>
        <Digit value={fixture.homeGoals} />
        <span className="text-text-lo">—</span>
        <Digit value={fixture.awayGoals} />
      </span>
      <span className={nameCls}>{fixture.away.shortName}</span>
      <Crest name={fixture.away.name} shortName={fixture.away.shortName} logoUrl={fixture.away.logoUrl} size={crest} useReal={useRealCrests} />
      <span className="ms-1 ps-2 border-s border-line flex items-center gap-1.5 font-mono text-[13px] normal-case">
        {live && <LiveDot />}
        <span className={live ? "text-live" : "text-text-md"}>{clockLabel(fixture, locale)}</span>
      </span>
      {fixture.source !== "live" && <ReplayBadge label={replayLabel} />}
    </div>
  );
}
