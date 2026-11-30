import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, m } from "motion/react";
import { CaretDown, PushPin, PushPinSlash } from "@phosphor-icons/react";
import { Card, cx, EmptyState, IconButton, LiveDot, TeamCrest } from "@pw/ui";
import {
  groupByCompetition,
  isFollowedFixture,
  kickoffTime,
  matchState,
  nowIndex,
  rulerPos,
  timelineSlots,
  type FollowSets,
  type MatchFixture,
} from "./model.ts";
import { MatchCard } from "./MatchCard.tsx";
import { useMatchPrefs } from "./prefs.ts";

/** List entrance: short stagger, no overshoot (tween, not spring), capped so long lists don't trail. */
const enter = (i: number) => ({
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] as const, delay: Math.min(i, 12) * 0.03 },
});

export type ViewProps = {
  fixtures: MatchFixture[];
  onOpen: (id: string) => void;
  selectedId?: string;
  follows: FollowSets;
  pinned: Set<string>;
  day: string;
};

// ── By competition ──────────────────────────────────────────────────────────
export function CompetitionView({ fixtures, onOpen, selectedId, follows, pinned }: ViewProps) {
  const { t } = useTranslation("matches");
  const groups = useMemo(() => groupByCompetition(fixtures, pinned), [fixtures, pinned]);
  const collapsed = useMatchPrefs((s) => s.collapsed);
  const toggle = useMatchPrefs((s) => s.toggleCollapsed);
  const togglePin = useMatchPrefs((s) => s.togglePin);
  const localPins = useMatchPrefs((s) => s.pins);
  if (!groups.length) return null;
  return (
    <div className="flex flex-col gap-4" data-testid="view-competition-list">
      {groups.map((g, gi) => {
        const id = g.competition.id;
        const open = !collapsed.has(id);
        const followedLeague = follows.leagues.has(id);
        const panel = `cmp-${id}`;
        return (
          <m.section key={id} {...enter(gi)} aria-labelledby={`${panel}-h`} data-testid="competition-group" data-competition-id={id}>
            <Card className="overflow-hidden">
              <div className="flex items-center gap-1 pe-1.5 border-b border-line">
                <h2 id={`${panel}-h`} className="min-w-0 flex-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={panel}
                    onClick={() => toggle(id)}
                    className="flex w-full min-h-14 items-center gap-3 ps-4 pe-2 text-start hover:bg-surface-2"
                    data-testid="competition-toggle"
                  >
                    <TeamCrest name={g.competition.name} shortName={g.competition.shortName?.slice(0, 3)} logoUrl={g.competition.logoUrl} size={28} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold text-ink" dir="auto">
                        {g.competition.name}
                      </span>
                      {(g.competition.country || g.competition.countryIso2) && (
                        <span className="block truncate text-sm text-ink-muted" dir="auto">
                          {g.competition.country ?? g.competition.countryIso2}
                        </span>
                      )}
                    </span>
                    {g.live > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-live-soft px-2.5 h-6 text-xs font-semibold text-live">
                        <LiveDot />
                        {t("group.live", { count: g.live })}
                      </span>
                    )}
                    <span className="text-sm tabular-nums text-ink-muted" aria-label={t("group.count", { count: g.fixtures.length })}>
                      {g.fixtures.length}
                    </span>
                    <CaretDown aria-hidden size={18} className={cx("text-ink-muted transition-transform duration-[var(--dur-base)]", !open && "-rotate-90 rtl:rotate-90")} />
                  </button>
                </h2>
                {!followedLeague && (
                  <IconButton
                    size="sm"
                    label={localPins.has(id) ? t("group.unpin", { name: g.competition.name }) : t("group.pin", { name: g.competition.name })}
                    aria-pressed={localPins.has(id)}
                    icon={localPins.has(id) ? <PushPinSlash size={18} /> : <PushPin size={18} weight={g.pinned ? "fill" : "regular"} />}
                    onClick={() => togglePin(id)}
                    data-testid="competition-pin"
                  />
                )}
              </div>
              <AnimatePresence initial={false}>
                {open && (
                  <m.ul
                    id={panel}
                    key="rows"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                    className="divide-y divide-line overflow-hidden"
                  >
                    {g.fixtures.map((f) => (
                      <li key={f.id}>
                        <MatchCard f={f} onOpen={onOpen} selected={selectedId === f.id} followed={isFollowedFixture(f, follows)} />
                      </li>
                    ))}
                  </m.ul>
                )}
              </AnimatePresence>
            </Card>
          </m.section>
        );
      })}
    </div>
  );
}

// ── Timeline ────────────────────────────────────────────────────────────────
function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Day ruler (00–24 with a tick per kick-off and the "now" marker) above kick-off slots with compact cards. */
export function TimelineView({ fixtures, onOpen, selectedId, follows, day }: ViewProps) {
  const { t, i18n } = useTranslation("matches");
  const now = useNow();
  const slots = useMemo(() => timelineSlots(fixtures), [fixtures]);
  const ni = nowIndex(slots, now, day);
  const nowRef = useRef<HTMLLIElement>(null);
  const slotRefs = useRef(new Map<number, HTMLElement>());
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || ni < 0 || !nowRef.current) return;
    scrolled.current = true;
    nowRef.current.scrollIntoView({ block: "center", behavior: "auto" });
  }, [ni]);
  if (!slots.length) return null;
  const nowLabel = kickoffTime(new Date(now).toISOString(), i18n.language);
  const nowMarker = (
    <li ref={nowRef} key="now" className="relative flex items-center gap-3 py-2" data-testid="timeline-now" aria-label={t("timeline.now", { time: nowLabel })}>
      <span className="w-14 shrink-0 text-end text-sm font-semibold text-live tabular-nums" dir="ltr">
        {nowLabel}
      </span>
      <span aria-hidden className="relative h-0.5 flex-1 rounded-full bg-live">
        <span className="absolute -top-[5px] -start-1 size-3 rounded-full bg-live" />
      </span>
      <span className="text-sm font-medium text-live">{t("timeline.nowShort")}</span>
    </li>
  );
  return (
    <div className="flex flex-col gap-5" data-testid="view-timeline-list">
      <div className="sticky top-0 z-[1] -mx-1 rounded-lg border border-line bg-surface/95 px-4 pt-3 pb-2 backdrop-blur-sm" aria-hidden>
        <div className="relative h-8" dir="ltr">
          {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => (
            <span key={h} className="absolute top-0 flex -translate-x-1/2 flex-col items-center" style={{ left: `${(h / 24) * 100}%` }}>
              <span className="h-2 w-px bg-line-strong/60" />
              <span className="mt-0.5 text-[11px] tabular-nums text-ink-muted">{String(h % 24).padStart(2, "0")}</span>
            </span>
          ))}
          {slots.map((s) => {
            const live = s.fixtures.some((f) => matchState(f) === "live");
            return (
              <button
                key={s.at}
                type="button"
                tabIndex={-1}
                onClick={() => slotRefs.current.get(s.at)?.scrollIntoView({ block: "start", behavior: "smooth" })}
                className="absolute -top-1 -translate-x-1/2 p-1"
                style={{ left: `${rulerPos(s.at, day) * 100}%` }}
              >
                <span className={cx("block w-1.5 rounded-full", live ? "bg-live" : "bg-brand")} style={{ height: 6 + Math.min(10, s.fixtures.length * 2) }} />
              </button>
            );
          })}
          {ni >= 0 && <span className="absolute -top-1 h-6 w-0.5 -translate-x-1/2 rounded-full bg-live" style={{ left: `${rulerPos(now, day) * 100}%` }} />}
        </div>
      </div>
      <ol className="flex flex-col gap-1">
        {slots.map((s, i) => (
          <SlotRow key={s.at} index={i} at={s.at} fixtures={s.fixtures} onOpen={onOpen} selectedId={selectedId} follows={follows} slotRefs={slotRefs} before={i === ni ? nowMarker : null} />
        ))}
        {ni === slots.length && nowMarker}
      </ol>
    </div>
  );
}

function SlotRow({
  index,
  at,
  fixtures,
  onOpen,
  selectedId,
  follows,
  slotRefs,
  before,
}: {
  index: number;
  at: number;
  fixtures: MatchFixture[];
  onOpen: (id: string) => void;
  selectedId?: string;
  follows: FollowSets;
  slotRefs: React.RefObject<Map<number, HTMLElement>>;
  before: React.ReactNode;
}) {
  const { i18n } = useTranslation("matches");
  const live = fixtures.some((f) => matchState(f) === "live");
  return (
    <>
      {before}
      <m.li
        {...enter(index)}
        ref={(el: HTMLLIElement | null) => {
          if (el) slotRefs.current.set(at, el);
          else slotRefs.current.delete(at);
        }}
        className="flex gap-3 scroll-mt-24"
        data-testid="timeline-slot"
      >
        <span className="flex w-14 shrink-0 flex-col items-end pt-3">
          <span className={cx("font-score text-2xl font-bold leading-none tabular-nums", live ? "text-live" : "text-ink")} dir="ltr">
            {kickoffTime(new Date(at).toISOString(), i18n.language)}
          </span>
        </span>
        <span aria-hidden className="relative flex w-3 shrink-0 justify-center">
          <span className="absolute inset-y-0 w-px bg-line" />
          <span className={cx("relative mt-4 size-3 rounded-full border-2 bg-surface", live ? "border-live" : "border-brand")} />
        </span>
        <ul className="grid min-w-0 flex-1 gap-2 pb-3 sm:grid-cols-2 xl:grid-cols-3">
          {fixtures.map((f) => (
            <li key={f.id} className="min-w-0">
              <MatchCard f={f} onOpen={onOpen} selected={selectedId === f.id} variant="card" followed={isFollowedFixture(f, follows)} />
              <CompetitionLine f={f} />
            </li>
          ))}
        </ul>
      </m.li>
    </>
  );
}

function CompetitionLine({ f }: { f: MatchFixture }) {
  const name = f.competition?.name ?? f.league.name;
  return (
    <span className="mt-1 block truncate px-1 text-xs text-ink-muted" dir="auto">
      {name}
    </span>
  );
}

// ── My matches ──────────────────────────────────────────────────────────────
export function MineView(props: ViewProps) {
  const { t } = useTranslation("matches");
  const mine = useMemo(() => props.fixtures.filter((f) => isFollowedFixture(f, props.follows) || props.pinned.has(f.competition?.id ?? f.league.id)), [props.fixtures, props.follows, props.pinned]);
  if (!mine.length) return <EmptyState text={t("mine.noneToday")} />;
  return <CompetitionView {...props} fixtures={mine} />;
}
