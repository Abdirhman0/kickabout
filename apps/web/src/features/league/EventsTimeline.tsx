import { useTranslation } from "react-i18next";
import { SoccerBall } from "@phosphor-icons/react";
import { matchTimeline, type Match } from "@pw/league";
import { cx } from "@pw/ui";
import { playerById, useLeague } from "./data.ts";

type Ev = ReturnType<typeof matchTimeline>["events"][number];

function GoalIcon({ type }: { type: Ev["goal"]["type"] }) {
  const { t } = useTranslation("league");
  if (type === "penalty")
    return (
      <span className="grid size-6 place-items-center rounded-full bg-ink text-[11px] font-bold text-surface" title={t("details.penalty")} aria-label={t("details.penalty")}>
        P
      </span>
    );
  return <SoccerBall aria-label={type === "own_goal" ? t("details.ownGoal") : t("details.goal")} size={24} weight={type === "own_goal" ? "regular" : "fill"} className={type === "own_goal" ? "text-danger" : "text-ink"} />;
}

function EventRow({ ev }: { ev: Ev }) {
  const { t } = useTranslation("league");
  const d = useLeague();
  const scorer = playerById(d, ev.goal.scorerId);
  const assist = ev.goal.assisterId ? playerById(d, ev.goal.assisterId) : undefined;
  const home = ev.side === "home";
  const text = (
    <div className={cx("min-w-0", home ? "text-end" : "text-start")}>
      <div className="truncate font-medium text-ink">
        <bdi>{scorer?.name}</bdi>
        {ev.goal.type === "own_goal" && <span className="ms-1 text-xs text-danger">({t("details.og")})</span>}
      </div>
      {assist && (
        <div className="truncate text-xs text-ink-muted">
          {t("details.assist")}: <bdi>{assist.name}</bdi>
        </div>
      )}
    </div>
  );
  return (
    <li className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 py-2" data-testid={`event-${ev.side}`}>
      <div className="flex min-w-0 items-center justify-end gap-2">{home && <>{text}<GoalIcon type={ev.goal.type} /></>}</div>
      <div className="flex w-14 flex-col items-center">
        <span className="font-display text-sm font-semibold tabular-nums text-ink" dir="ltr">{ev.goal.minute}'</span>
        <span className="font-display text-[11px] tabular-nums text-ink-muted" dir="ltr">{ev.score[0]}–{ev.score[1]}</span>
      </div>
      <div className="flex min-w-0 items-center gap-2">{!home && <><GoalIcon type={ev.goal.type} />{text}</>}</div>
    </li>
  );
}

function Separator({ label, score }: { label: string; score: [number, number] }) {
  return (
    <li className="my-1 flex items-center gap-3 text-xs text-ink-muted" role="separator" aria-label={`${label} ${score[0]}–${score[1]}`}>
      <span className="h-px flex-1 bg-line" />
      <span className="rounded-full bg-surface-2 px-3 py-1 font-medium">
        {label} <span className="font-display tabular-nums text-ink" dir="ltr">{score[0]}–{score[1]}</span>
      </span>
      <span className="h-px flex-1 bg-line" />
    </li>
  );
}

/** Goals only (normal, penalty, own goal) with half-time and full-time separators. Home on one side, away on the other. */
export function EventsTimeline({ match }: { match: Match }) {
  const { t } = useTranslation("league");
  const d = useLeague();
  const tl = matchTimeline(d, match.id);
  const first = tl.events.filter((e) => e.goal.minute <= tl.halfMinute);
  const second = tl.events.filter((e) => e.goal.minute > tl.halfMinute);
  return (
    <ol className="flex flex-col" data-testid="events-timeline">
      {first.map((ev) => <EventRow key={ev.goal.id} ev={ev} />)}
      <Separator label={t("details.halfTime")} score={tl.halfTime} />
      {second.map((ev) => <EventRow key={ev.goal.id} ev={ev} />)}
      <Separator label={t("details.fullTime")} score={tl.fullTime} />
      {!tl.events.length && <li className="py-2 text-center text-sm text-ink-muted">{t("details.noGoals")}</li>}
    </ol>
  );
}
