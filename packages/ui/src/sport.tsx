import type { ReactNode } from "react";
import { AnimatePresence, m } from "motion/react";
import { Check } from "@phosphor-icons/react";
import { Avatar, TeamCrest } from "./crest.tsx";
import { LiveDot } from "./primitives.tsx";
import { cx } from "./util.ts";

// ── Stepper ─────────────────────────────────────────────────────────────────

/** Create-flow stepper: numbered (it IS a sequence), current step marked with aria-current="step". */
export function Stepper({ steps, current, label, className }: { steps: string[]; current: number; label: string; className?: string }) {
  return (
    <nav aria-label={label} className={className}>
      <ol className="flex items-center gap-2">
        {steps.map((s, i) => {
          const done = i < current;
          const on = i === current;
          return (
            <li key={s} aria-current={on ? "step" : undefined} className={cx("flex min-w-0 items-center gap-2", i < steps.length - 1 && "flex-1")}>
              <span
                className={cx(
                  "inline-flex size-8 shrink-0 items-center justify-center rounded-full font-score text-lg font-bold transition-colors duration-[var(--dur-base)]",
                  done && "bg-brand text-brand-ink",
                  on && "bg-ink text-bg",
                  !done && !on && "bg-surface-2 text-ink-muted border border-line",
                )}
              >
                {done ? <Check aria-hidden size={16} weight="bold" /> : i + 1}
              </span>
              <span className={cx("truncate text-sm", on ? "font-semibold text-ink" : "text-ink-muted", !on && "max-sm:sr-only")}>
                {s}
              </span>
              {i < steps.length - 1 && <span aria-hidden className={cx("h-0.5 flex-1 min-w-3 rounded-full", done ? "bg-brand" : "bg-line")} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ── Progress meter ("8 / 10 in") ────────────────────────────────────────────

/**
 * Squad meter. Up to 22 slots render as "bibs" (one pip per player), more as a bar. The number pair uses the score
 * face; `unit` is the localized word after it ("in"). Full squads turn green.
 */
export function ProgressMeter({ value, max, unit, label, size = "md", className }: {
  value: number;
  max: number;
  /** Short word after the count, e.g. "in". */
  unit: string;
  /** Full accessible text, e.g. "8 of 10 players in". */
  label: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const v = Math.max(0, Math.min(value, max));
  const full = v >= max && max > 0;
  const pips = max <= 22;
  return (
    <div
      role="meter"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={v}
      aria-valuetext={label}
      aria-label={label}
      data-testid="progress-meter"
      className={cx("flex items-center gap-3", className)}
    >
      <span className="inline-flex items-baseline gap-1 whitespace-nowrap" dir="ltr">
        <span className={cx("font-score font-bold tabular-nums leading-none", size === "sm" ? "text-xl" : "text-3xl", full ? "text-success" : "text-ink")}>
          {v}
        </span>
        <span className={cx("font-score font-semibold text-ink-muted leading-none", size === "sm" ? "text-base" : "text-xl")}>/ {max}</span>
      </span>
      <span className="text-sm text-ink-muted">{unit}</span>
      <span aria-hidden className="flex flex-1 items-center gap-[3px] min-w-12">
        {pips ? (
          Array.from({ length: max }, (_, i) => (
            <span key={i} className={cx("relative h-2.5 flex-1 overflow-hidden rounded-full bg-surface-3", size === "sm" && "h-2")}>
              {i < v && (
                <m.span
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.22, delay: Math.min(i, 10) * 0.025 }}
                  className={cx("absolute inset-0 rounded-full", full ? "bg-success" : "bg-brand")}
                />
              )}
            </span>
          ))
        ) : (
          <span className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-surface-3">
            <m.span
              className={cx("absolute inset-y-0 start-0 rounded-full", full ? "bg-success" : "bg-brand")}
              initial={false}
              animate={{ width: `${(v / Math.max(1, max)) * 100}%` }}
              transition={{ type: "spring", stiffness: 260, damping: 32 }}
            />
          </span>
        )}
      </span>
    </div>
  );
}

// ── Rows ────────────────────────────────────────────────────────────────────

/** Person row: avatar, name, one line of meta, optional badges and one trailing action. */
export function PlayerRow({ name, src, meta, badges, trailing, className, as: As = "div" }: {
  name: string;
  src?: string | null;
  meta?: ReactNode;
  badges?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  as?: "div" | "li";
}) {
  return (
    <As className={cx("flex min-h-16 items-center gap-3 py-2", className)}>
      <Avatar name={name} src={src} size={44} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-base font-medium text-ink">{name}</span>
          {badges}
        </div>
        {meta && <div className="truncate text-sm text-ink-muted">{meta}</div>}
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </As>
  );
}

export type MatchTeam = { name: string; shortName?: string; logoUrl?: string | null };
export type MatchState = "scheduled" | "live" | "paused" | "finished" | "postponed";

/**
 * Pro match row: crests, names, score (or kick-off time), status. Home sits at the inline start, so in Arabic the
 * home team is on the right and its score stays next to it. Digits are always Latin.
 */
export function MatchRow({
  home,
  away,
  homeGoals,
  awayGoals,
  state,
  status,
  kickoff,
  useRealCrests = true,
  highlight,
  className,
  trailing,
}: {
  home: MatchTeam;
  away: MatchTeam;
  homeGoals: number | null;
  awayGoals: number | null;
  state: MatchState;
  /** Short status text: "67'", "HT", "FT", "Postponed". */
  status: string;
  /** Kick-off time text, shown instead of a score before the match. */
  kickoff?: string;
  useRealCrests?: boolean;
  /** Flash the score (goal just scored). */
  highlight?: boolean;
  className?: string;
  trailing?: ReactNode;
}) {
  const live = state === "live" || state === "paused";
  const showScore = state !== "scheduled" && state !== "postponed" && homeGoals !== null && awayGoals !== null;
  const won = (a: number | null, b: number | null) => showScore && state === "finished" && (a ?? 0) > (b ?? 0);
  const team = (t: MatchTeam, win: boolean, end: boolean) => (
    <div className={cx("flex min-w-0 flex-1 items-center gap-2.5", end && "flex-row-reverse text-end")}>
      <TeamCrest name={t.name} shortName={t.shortName} logoUrl={t.logoUrl} size={28} useReal={useRealCrests} />
      <span className={cx("truncate text-base text-ink", win && "font-semibold")}>
        {t.name}
      </span>
    </div>
  );
  return (
    <div data-testid="match-row" data-state={state} className={cx("flex min-h-16 items-center gap-3 px-4 py-2.5", className)}>
      <div className="flex w-14 shrink-0 flex-col items-start gap-1">
        <span className={cx("inline-flex items-center gap-1.5 text-sm font-medium tabular-nums", live ? "text-live" : "text-ink-muted")} dir="ltr">
          {live && <LiveDot />}
          {status}
        </span>
      </div>
      {team(home, won(homeGoals, awayGoals), false)}
      <div className={cx("flex shrink-0 items-center justify-center gap-1.5 min-w-16 rounded-md px-2 py-1", highlight && "bg-warning-soft")}>
        {showScore ? (
          <>
            <ScoreDigit value={homeGoals!} className="text-2xl" />
            <span aria-hidden className="font-score text-xl text-ink-muted">–</span>
            <ScoreDigit value={awayGoals!} className="text-2xl" />
          </>
        ) : (
          <span className="font-score text-xl font-semibold tabular-nums text-ink-muted" dir="ltr">
            {kickoff ?? "–"}
          </span>
        )}
      </div>
      {team(away, won(awayGoals, homeGoals), true)}
      {trailing}
    </div>
  );
}

/** One score number; a new value slides in from below ("tick"), reduced motion → instant. */
export function ScoreDigit({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cx("relative inline-flex overflow-hidden font-score font-bold tabular-nums leading-none text-ink", className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
          key={value}
          initial={{ y: "70%", opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: "-70%", opacity: 0 }}
          transition={{ type: "spring", stiffness: 420, damping: 30 }}
          className="inline-block"
        >
          {value}
        </m.span>
      </AnimatePresence>
    </span>
  );
}

/** Big score for match headers: crests, score in the display face, status line under it. */
export function ScoreBlock({ home, away, homeGoals, awayGoals, state, status, kickoff, useRealCrests = true, className }: {
  home: MatchTeam;
  away: MatchTeam;
  homeGoals: number | null;
  awayGoals: number | null;
  state: MatchState;
  status: string;
  kickoff?: string;
  useRealCrests?: boolean;
  className?: string;
}) {
  const live = state === "live" || state === "paused";
  const showScore = state !== "scheduled" && state !== "postponed" && homeGoals !== null && awayGoals !== null;
  const side = (t: MatchTeam) => (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
      <TeamCrest name={t.name} shortName={t.shortName} logoUrl={t.logoUrl} size={56} useReal={useRealCrests} />
      <span className="line-clamp-2 text-base font-medium text-ink">{t.name}</span>
    </div>
  );
  return (
    <div data-testid="score-block" className={cx("flex items-start gap-4", className)}>
      {side(home)}
      <div className="flex shrink-0 flex-col items-center gap-1.5 pt-1">
        {showScore ? (
          <div className="flex items-center gap-3">
            <ScoreDigit value={homeGoals!} className="text-[length:var(--fs-score)]" />
            <span aria-hidden className="font-score text-4xl text-ink-muted">–</span>
            <ScoreDigit value={awayGoals!} className="text-[length:var(--fs-score)]" />
          </div>
        ) : (
          <span className="font-score text-5xl font-bold text-ink" dir="ltr">
            {kickoff ?? "–"}
          </span>
        )}
        <span className={cx("inline-flex items-center gap-1.5 text-sm font-medium", live ? "text-live" : "text-ink-muted")} dir="ltr">
          {live && <LiveDot />}
          {status}
        </span>
      </div>
      {side(away)}
    </div>
  );
}
