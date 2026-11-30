import { lazy, Suspense, useCallback, useDeferredValue, useMemo, useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, m } from "motion/react";
import { CalendarBlank, Check, Funnel, MagnifyingGlass, SlidersHorizontal, WifiSlash, X } from "@phosphor-icons/react";
import { VIEW_ICON, ViewPrefsForm } from "./PrefsForm.tsx";
import { Button, Calendar, Chip, cx, EmptyState, ErrorState, IconButton, LiveDot, Skeleton, SegmentedControl, TeamCrest, useIsMobile } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useLive } from "../live/store.ts";
import { GlobeBoundary } from "../live/globe/GlobeBoundary.tsx";
import { FollowingPanel } from "../following/pages.tsx";
import { useFollowSets, useMatches, usePinned } from "./data.ts";
import { MatchPage, MatchSheet } from "./MatchDetail.tsx";
import { addDays, applyFilters, localDay, matchState, type Competition, type MatchFixture, type ViewKey } from "./model.ts";
import { useMatchPrefs } from "./prefs.ts";
import { useThemeKey } from "./theme.ts";
import { CompetitionView, MineView, TimelineView, type ViewProps } from "./views.tsx";

const GlobeView = lazy(() => import("../live/globe/GlobeView.tsx"));


/** "Last updated hh:mm" when not on realtime (polling / offline) — never an error screen. */
export function SyncStamp() {
  const { t, i18n } = useTranslation("live");
  const status = useLive((s) => s.status);
  const lastUpdated = useLive((s) => s.lastUpdated);
  if (status === "realtime" || status === "connecting") return null;
  const time = lastUpdated ? new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit", hour12: false, numberingSystem: "latn" }).format(lastUpdated) : null;
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-ink-muted" data-testid="sync-stamp" role="status">
      {status === "offline" && <WifiSlash aria-hidden size={16} />}
      {time ? t("sync.lastUpdated", { time }) : t("sync.waiting")}
    </span>
  );
}

// ── date strip ──────────────────────────────────────────────────────────────
function DateStrip({ day, onChange }: { day: string; onChange: (d: string) => void }) {
  const { t, i18n } = useTranslation("matches");
  const today = localDay();
  const [open, setOpen] = useState(false);
  const quick = [addDays(today, -1), today, addDays(today, 1)];
  const label = (d: string) => (d === today ? t("date.today") : d === addDays(today, -1) ? t("date.yesterday") : d === addDays(today, 1) ? t("date.tomorrow") : "");
  const fmt = (d: string) => new Intl.DateTimeFormat(i18n.language, { weekday: "short", day: "numeric", month: "short", numberingSystem: "latn" }).format(new Date(`${d}T12:00:00`));
  const [y, mo, dd] = day.split("-").map(Number) as [number, number, number];
  return (
    <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]" role="group" aria-label={t("date.label")}>
      {quick.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={d === day}
          onClick={() => onChange(d)}
          data-testid={`date-${d === today ? "today" : d < today ? "yesterday" : "tomorrow"}`}
          className={cx(
            "flex h-12 min-w-24 shrink-0 flex-col items-center justify-center rounded-lg border px-3 leading-tight transition-colors duration-[var(--dur-quick)]",
            d === day ? "border-ink bg-ink text-bg" : "border-line bg-surface text-ink hover:border-line-strong",
          )}
        >
          <span className="text-sm font-semibold">{label(d)}</span>
          <span className={cx("text-xs", d === day ? "text-bg/75" : "text-ink-muted")}>{fmt(d)}</span>
        </button>
      ))}
      {!quick.includes(day) && (
        <span className="flex h-12 shrink-0 items-center rounded-lg border border-ink bg-ink px-4 text-sm font-semibold text-bg" aria-current="date">
          {fmt(day)}
        </span>
      )}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <IconButton variant="secondary" label={t("date.pick")} icon={<CalendarBlank size={20} />} data-testid="date-calendar" className="size-12 rounded-lg" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" sideOffset={6} collisionPadding={12} className="z-50 rounded-lg border border-line bg-surface p-2 shadow-lg">
            <Calendar
              value={new Date(y, mo - 1, dd)}
              locale={i18n.language}
              onChange={(d) => {
                onChange(localDay(d));
                setOpen(false);
              }}
            />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

// ── competition filter ──────────────────────────────────────────────────────
function CompetitionFilter({ competitions, value, onChange }: { competitions: Competition[]; value: string[]; onChange: (v: string[]) => void }) {
  const { t } = useTranslation("matches");
  const [q, setQ] = useState("");
  const shown = competitions.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button size="md" variant="secondary" iconStart={<Funnel aria-hidden size={18} />} data-testid="competition-filter">
          {value.length ? t("filter.some", { count: value.length }) : t("filter.all")}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={12} className="z-50 flex max-h-[min(70vh,480px)] w-[min(320px,calc(100vw-24px))] flex-col rounded-lg border border-line bg-surface shadow-lg">
          <div className="border-b border-line p-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("filter.search")}
              aria-label={t("filter.search")}
              className="h-11 w-full rounded-md border border-line bg-surface-2 px-3 text-base text-ink placeholder:text-ink-muted"
            />
          </div>
          <ul className="flex-1 overflow-y-auto p-1" role="group" aria-label={t("filter.label")}>
            {shown.map((c) => {
              const on = value.includes(c.id);
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => onChange(on ? value.filter((x) => x !== c.id) : [...value, c.id])}
                    className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 text-start hover:bg-surface-2"
                    data-testid="competition-option"
                  >
                    <TeamCrest name={c.name} logoUrl={c.logoUrl} size={22} />
                    <span className="min-w-0 flex-1 truncate text-base" dir="auto">
                      {c.name}
                    </span>
                    <span aria-hidden className={cx("inline-flex size-5 items-center justify-center rounded border", on ? "border-brand bg-brand text-brand-ink" : "border-line-strong")}>
                      {on && <Check size={14} weight="bold" />}
                    </span>
                  </button>
                </li>
              );
            })}
            {!shown.length && <li className="px-3 py-4 text-sm text-ink-muted">{t("filter.none")}</li>}
          </ul>
          {value.length > 0 && (
            <div className="border-t border-line p-2">
              <Button size="sm" variant="ghost" onClick={() => onChange([])}>
                {t("filter.clear")}
              </Button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function PrefsPopover() {
  const { t } = useTranslation("matches");
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <IconButton variant="secondary" label={t("prefs.title")} icon={<SlidersHorizontal size={20} />} data-testid="view-settings" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={12} className="z-50 w-[min(360px,calc(100vw-24px))] rounded-lg border border-line bg-surface p-4 shadow-lg">
          <p className="mb-3 text-lg font-semibold text-ink">{t("prefs.title")}</p>
          <ViewPrefsForm idPrefix="vp" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ── globe (secondary) ───────────────────────────────────────────────────────
function GlobePane({ fixtures, follows, onOpen }: { fixtures: MatchFixture[]; follows: ViewProps["follows"]; onOpen: (id: string) => void }) {
  const { t } = useTranslation("live");
  const theme = useThemeKey();
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(0);
  const followed = useMemo(
    () => new Set(fixtures.filter((f) => follows.fixtures.has(f.id) || follows.teams.has(f.home.id) || follows.teams.has(f.away.id) || follows.leagues.has(f.league.id)).map((f) => f.id)),
    [fixtures, follows],
  );
  const notice = (retry: () => void) => (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-4" role="status" data-testid="globe-fallback">
      <span className="text-base text-ink">{t("globe.failed")}</span>
      <Button size="sm" onClick={retry}>
        {t("globe.retry")}
      </Button>
    </div>
  );
  const frame = "relative h-[min(68dvh,720px)] min-h-[360px] overflow-hidden rounded-xl border border-line bg-surface-2";
  if (error)
    return notice(() => {
      setError(null);
      setKey((k) => k + 1);
    });
  return (
    <GlobeBoundary fallback={(reset) => notice(() => (reset(), setKey((k) => k + 1)))}>
      <div className={frame}>
        <Suspense fallback={<Skeleton className="absolute inset-0" rounded="lg" />}>
          <GlobeView key={`${theme}-${key}`} theme={theme} fixtures={fixtures} followed={followed} onOpen={onOpen} onFatal={setError} />
          {fixtures.some((f) => f.source !== "live") && (
            <div className="pointer-events-none absolute top-3 start-3 z-10" data-testid="globe-replay-badge">
              <span className="inline-flex h-7 items-center rounded-full bg-warning-soft px-3 text-xs font-semibold text-warning shadow-sm">{t("common:replay.badge")}</span>
            </div>
          )}
        </Suspense>
      </div>
    </GlobeBoundary>
  );
}

// ── page ────────────────────────────────────────────────────────────────────
function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden data-testid="matches-skeleton">
      {[0, 1, 2].map((i) => (
        <div key={i} className="rounded-lg border border-line bg-surface">
          <div className="flex items-center gap-3 border-b border-line p-4">
            <Skeleton className="size-7" rounded="full" />
            <Skeleton className="h-4 w-40" />
          </div>
          {[0, 1, 2].map((j) => (
            <div key={j} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="h-4 w-10" />
              <Skeleton className="size-6" rounded="full" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-6 w-6" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function MatchesPage() {
  const { t } = useTranslation("matches");
  useDocumentTitle(t("title"));
  const search = useSearch({ from: "/matches" });
  const navigate = useNavigate({ from: "/matches" });
  const mobile = useIsMobile();
  const { primary, secondary } = useMatchPrefs();
  const view: ViewKey = search.view ?? primary;
  const day = search.date ?? localDay();
  const data = useMatches(day);
  const follows = useFollowSets();
  const pinned = usePinned();
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [competitions, setCompetitions] = useState<string[]>([]);
  const [liveOnly, setLiveOnly] = useState(false);
  const shown = useMemo(() => applyFilters(data.fixtures, { q: deferredQ, competitions, liveOnly }), [data.fixtures, deferredQ, competitions, liveOnly]);
  const liveCount = data.fixtures.filter((f) => matchState(f) === "live").length;

  const setView = (v: ViewKey) => void navigate({ search: (s) => ({ ...s, view: v === primary ? undefined : v }), replace: true });
  const setDay = (d: string) => void navigate({ search: (s) => ({ ...s, date: d === localDay() ? undefined : d }) });
  const open = useCallback(
    (id: string) => {
      if (!mobile && view !== "globe") void navigate({ to: "/matches/$id", params: { id } });
      else void navigate({ search: (s) => ({ ...s, fixture: id }) });
    },
    [mobile, view, navigate],
  );
  const close = useCallback(() => void navigate({ search: (s) => ({ ...s, fixture: undefined }) }), [navigate]);

  const options = [primary, secondary, ...(view !== primary && view !== secondary ? [view] : [])].map((v) => {
    const I = VIEW_ICON[v];
    return { value: v, label: <span className={cx("whitespace-nowrap", mobile && "sr-only")}>{t(`view.${v}`)}</span>, icon: <I size={18} />, "data-testid": `view-${v}` };
  });

  const props: ViewProps = { fixtures: shown, onOpen: open, selectedId: search.fixture, follows, pinned, day };
  const filtered = q || competitions.length || liveOnly;
  let body: ReactNode;
  if (view === "globe") body = <GlobePane fixtures={shown} follows={follows} onOpen={open} />;
  else if (data.loading) body = <ListSkeleton />;
  else if (data.error) body = <ErrorState text={t("state.error")} retryLabel={t("common:state.retry")} onRetry={data.refetch} />;
  else if (view === "mine")
    body = (
      <div className="flex flex-col gap-6">
        <section className="rounded-lg border border-line bg-surface p-4 desk:p-5" aria-label={t("mine.following")}>
          <h2 className="mb-3 text-lg font-semibold text-ink">{t("mine.following")}</h2>
          <FollowingPanel />
        </section>
        <MineView {...props} />
      </div>
    );
  else if (!shown.length)
    body = (
      <EmptyState
        text={filtered ? t("empty.filtered") : t("empty.day")}
        action={
          filtered ? (
            <Button
              size="sm"
              onClick={() => {
                setQ("");
                setCompetitions([]);
                setLiveOnly(false);
              }}
            >
              {t("filter.clear")}
            </Button>
          ) : day !== addDays(localDay(), 1) ? (
            <Button size="sm" onClick={() => setDay(addDays(localDay(), 1))}>
              {t("empty.tomorrow")}
            </Button>
          ) : undefined
        }
      />
    );
  else if (view === "timeline") body = <TimelineView {...props} />;
  else body = <CompetitionView {...props} />;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-16 pt-5 desk:px-6 desk:pt-8" data-testid="matches-page" data-view={view}>
      <header className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl">{t("title")}</h1>
        <span role="status" aria-atomic="true" className="inline-flex items-center gap-2 text-base text-ink-muted" data-testid="live-count">
          {liveCount > 0 && <LiveDot />}
          <span className="font-score text-xl font-bold tabular-nums text-ink" dir="ltr">
            {liveCount}
          </span>
          {t("liveNow", { count: liveCount })}
        </span>
        <SyncStamp />
        <div className="ms-auto flex items-center gap-2">
          <SegmentedControl options={options} value={view} onChange={setView} label={t("view.label")} size="sm" />
          <PrefsPopover />
        </div>
      </header>
      <div className="mb-5 flex flex-col gap-3">
        <DateStrip day={day} onChange={setDay} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-56">
            <span className="sr-only">{t("search.label")}</span>
            <MagnifyingGlass aria-hidden size={18} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("search.placeholder")}
              className="h-11 w-full rounded-md border border-line-strong/60 bg-surface ps-10 pe-10 text-base text-ink placeholder:text-ink-muted"
              data-testid="matches-search"
            />
            {q && (
              <button type="button" onClick={() => setQ("")} aria-label={t("search.clear")} className="absolute end-1 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2">
                <X aria-hidden size={16} />
              </button>
            )}
          </label>
          <CompetitionFilter competitions={data.competitions} value={competitions} onChange={setCompetitions} />
          <Chip selected={liveOnly} onClick={() => setLiveOnly(!liveOnly)} icon={<LiveDot className={cx(!liveOnly && "opacity-60")} />}>
            <span data-testid="live-only">{t("filter.liveOnly")}</span>
          </Chip>
        </div>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={view} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}>
          {body}
        </m.div>
      </AnimatePresence>
      <MatchSheet fixtureId={search.fixture} onClose={close} />
    </div>
  );
}

/** Route component for `/matches/$id`. */
export function MatchRoutePage() {
  const { id } = useParams({ from: "/matches/$id" });
  return <MatchPage id={id} />;
}
