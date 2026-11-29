import type { FixtureSummary } from "@pw/contracts";
import { LIVE_STATUSES } from "@pw/contracts/consts";
import { Crest } from "./crest.tsx";
import { LiveDot, ReplayBadge } from "./primitives.tsx";
import { ScoreDigit } from "./sport.tsx";
import { cx } from "./util.ts";

export function clockLabel(f: Pick<FixtureSummary, "status" | "elapsed" | "kickoffUtc">, locale = "en"): string {
  if (f.status === "NS" || f.status === "PST") {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false, numberingSystem: "latn" }).format(new Date(f.kickoffUtc));
  }
  if (f.status === "HT" || f.status === "FT" || f.status === "AET" || f.status === "PEN" || f.status === "BT" || f.status === "P") return f.status;
  return f.elapsed != null ? `${f.elapsed}'` : f.status;
}

/**
 * Compact score line: [crest] HOM 2 – 1 AWY [crest] | 67'. Latin digits in every locale; the cluster stays LTR
 * inside RTL pages (v1 contract, used by Live/Following until Phase C rebuilds them on MatchRow).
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
  const crest = size === "lg" ? 40 : size === "sm" ? 18 : 24;
  const scoreCls = size === "lg" ? "text-5xl" : size === "sm" ? "text-lg" : "text-2xl";
  const nameCls = size === "lg" ? "text-2xl" : size === "sm" ? "text-sm" : "text-base";
  return (
    <div dir="ltr" data-testid="scorebug" className={cx("inline-flex items-center gap-2 text-ink", className)}>
      <Crest name={fixture.home.name} shortName={fixture.home.shortName} logoUrl={fixture.home.logoUrl} size={crest} useReal={useRealCrests} />
      <span className={cx("font-score font-semibold tracking-wide", nameCls)}>{fixture.home.shortName}</span>
      <span className={cx("flex items-center gap-1.5 rounded-md px-1.5 transition-colors duration-200", goalFlash && "bg-warning-soft")}>
        <ScoreDigit value={fixture.homeGoals ?? 0} className={cx(scoreCls, fixture.homeGoals === null && "opacity-0")} />
        <span className="font-score text-ink-muted">–</span>
        <ScoreDigit value={fixture.awayGoals ?? 0} className={cx(scoreCls, fixture.awayGoals === null && "opacity-0")} />
      </span>
      <span className={cx("font-score font-semibold tracking-wide", nameCls)}>{fixture.away.shortName}</span>
      <Crest name={fixture.away.name} shortName={fixture.away.shortName} logoUrl={fixture.away.logoUrl} size={crest} useReal={useRealCrests} />
      <span className="ms-1 flex items-center gap-1.5 border-s border-line ps-2 text-sm font-medium tabular-nums">
        {live && <LiveDot />}
        <span className={live ? "text-live" : "text-ink-muted"}>{clockLabel(fixture, locale)}</span>
      </span>
      {fixture.source !== "live" && <ReplayBadge label={replayLabel} />}
    </div>
  );
}
