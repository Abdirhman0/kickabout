import { memo, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cx, LiveDot, ReplayBadge, ScoreDigit, TeamCrest } from "@pw/ui";
import { clockText, competitionOf, matchState, type MatchFixture } from "./model.ts";
import "./matches.css";

/** Which side just scored (home/away) — derived from score increases after mount, cleared after 3 s. */
function useGoalSide(f: MatchFixture): { side: "home" | "away" | null; key: number } {
  const prev = useRef<[number | null, number | null]>([f.homeGoals, f.awayGoals]);
  const [flash, setFlash] = useState<{ side: "home" | "away" | null; key: number }>({ side: null, key: 0 });
  useEffect(() => {
    const [h, a] = prev.current;
    prev.current = [f.homeGoals, f.awayGoals];
    const side = (f.homeGoals ?? 0) > (h ?? 0) ? "home" : (f.awayGoals ?? 0) > (a ?? 0) ? "away" : null;
    if (!side || h === null || a === null) return;
    setFlash((x) => ({ side, key: x.key + 1 }));
    const t = setTimeout(() => setFlash((x) => ({ ...x, side: null })), 3_000);
    return () => clearTimeout(t);
  }, [f.homeGoals, f.awayGoals]);
  return flash;
}

/**
 * One match: real crests (generated crest fallback), names, score in the display face with a slide-in "tick" on goals,
 * live minute with a pulsing dot only while live, REPLAY badge only for replay rows. `card` = compact timeline card.
 */
export const MatchCard = memo(function MatchCard({
  f,
  onOpen,
  selected,
  variant = "row",
  showCompetition,
  followed,
}: {
  f: MatchFixture;
  onOpen: (id: string) => void;
  selected?: boolean;
  variant?: "row" | "card";
  showCompetition?: boolean;
  followed?: boolean;
}) {
  const { t, i18n } = useTranslation("matches");
  const state = matchState(f);
  const live = state === "live";
  const scored = state === "live" || state === "finished";
  const goal = useGoalSide(f);
  const clock = clockText(f, i18n.language);
  const win = (a: number | null, b: number | null) => state === "finished" && (a ?? 0) > (b ?? 0);
  const c = competitionOf(f);
  const name = (team: MatchFixture["home"], w: boolean, cls: string) => (
    <span className={cx("flex min-w-0 items-center gap-2.5", cls)}>
      <TeamCrest name={team.name} shortName={team.shortName} logoUrl={team.logoUrl} size={variant === "card" ? 22 : 26} />
      <span className={cx("truncate text-base", w ? "font-semibold text-ink" : "text-ink", state === "finished" && !w && "text-ink-muted")} dir="auto">
        {team.name}
      </span>
    </span>
  );
  const score = (v: number | null, side: "home" | "away", cls: string) => (
    <span
      className={cx("flex min-w-7 items-center px-1", goal.side === side && "mx-goal", cls)}
      dir="ltr"
    >
      {scored && v !== null ? <ScoreDigit value={v} className={cx(variant === "card" ? "text-xl" : "text-2xl", state === "finished" && "text-ink-muted")} /> : null}
    </span>
  );
  const label = t("row.label", {
    home: f.home.name,
    away: f.away.name,
    score: scored ? `${f.homeGoals ?? 0}–${f.awayGoals ?? 0}` : "",
    status: live ? t("row.liveAt", { clock }) : state === "upcoming" ? t("row.kickoffAt", { time: clock }) : clock,
  });
  return (
    <button
      type="button"
      data-testid="match-card"
      data-fixture-id={f.id}
      data-state={state}
      aria-label={label}
      aria-current={selected ? "true" : undefined}
      onClick={() => onOpen(f.id)}
      className={cx(
        "mx-row w-full min-h-16 px-4 py-2.5 text-start transition-colors duration-[var(--dur-quick)]",
        "hover:bg-surface-2 active:bg-surface-3 focus-visible:-outline-offset-2",
        variant === "card" && "mx-card rounded-lg border border-line bg-surface shadow-sm px-3",
        selected && "bg-surface-2",
      )}
    >
      <span className="mx-st flex flex-col items-start gap-1 self-center">
        <span className={cx("inline-flex items-center gap-1.5 text-sm font-medium tabular-nums", live ? "text-live" : "text-ink-muted")} dir="ltr">
          {live && <LiveDot />}
          {clock}
        </span>
        {f.source !== "live" && variant === "row" && <ReplayBadge label={t("common:replay.badge")} className="h-5 px-1.5 text-[11px] desk:hidden" />}
        {followed && <span className="sr-only">{t("row.followed")}</span>}
      </span>
      {name(f.home, win(f.homeGoals, f.awayGoals), "mx-home")}
      {score(f.homeGoals, "home", "mx-hs")}
      <span aria-hidden className="mx-dash text-center font-score text-xl text-ink-muted">
        {scored ? "–" : ""}
      </span>
      {score(f.awayGoals, "away", "mx-as")}
      {name(f.away, win(f.awayGoals, f.homeGoals), "mx-away")}
      <span className="mx-meta min-w-0 items-center justify-end gap-2">
        {f.source !== "live" && <ReplayBadge label={t("common:replay.badge")} />}
        {showCompetition && (
          <span className="truncate text-sm text-ink-muted" dir="auto">
            {c.name}
          </span>
        )}
      </span>
    </button>
  );
});
