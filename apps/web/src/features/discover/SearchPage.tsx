// Full-screen Discover search (/discover/search?q=&tab=): tabs People · Clubs · Leagues · Groups, recent searches
// before typing, keyboard-first (combobox + listbox; ←/→ on the tabs). Back / Escape closes it.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useCanGoBack, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ClockCounterClockwise, MagnifyingGlass, Trophy, X } from "@phosphor-icons/react";
import { Avatar, GeneratedCrest, TeamCrest, cx } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useMe } from "../../lib/auth.ts";
import { leagueName, useLeague } from "../league/data.ts";
import { useArea } from "../play/area.ts";
import { displayName, pushRecent, useGroupSearch, usePeopleResults, useTabSearch } from "./api.ts";
import {
  clearSearchRecent, hrefOf, leagueResults, pushSearchRecent, readSearchRecent, SEARCH_TABS, TAB_KINDS, type ResultItem, type SearchTab,
} from "./feed.ts";
import { Flag } from "./ui.tsx";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

function ResultMark({ r }: { r: ResultItem }) {
  switch (r.kind) {
    case "player":
    case "person":
    case "lgPlayer":
      return <Avatar name={displayName(r.name)} size={40} />;
    case "team":
      return <TeamCrest name={r.name} size={40} />;
    case "amTeam":
    case "lgTeam":
      return <TeamCrest name={r.name} size={40} useReal={false} />;
    case "group":
      return <GeneratedCrest seed={r.seed ?? r.id} code={initials(r.name)} size={40} />;
    case "league":
    case "lgLeague":
      return (
        <span className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-surface-2 text-ink-muted">
          <Trophy aria-hidden size={20} />
        </span>
      );
  }
}

export function DiscoverSearchPage() {
  const { t, i18n } = useTranslation("discover");
  useDocumentTitle(t("find.docTitle"));
  const id = useId();
  const search = useSearch({ from: "/discover/search" });
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const tab: SearchTab = search.tab ?? "people";
  const [text, setText] = useState(search.q ?? "");
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<ResultItem[]>(readSearchRecent);
  const inputRef = useRef<HTMLInputElement>(null);
  const { data: me } = useMe();
  const { area } = useArea();
  const d = useLeague();

  // keep ?q= in the URL (replace, so typing doesn't fill the history)
  useEffect(() => {
    const q = text.trim() ? text : undefined;
    if (q === search.q) return;
    const h = setTimeout(() => void navigate({ to: "/discover/search", search: { q, tab: search.tab }, replace: true }), 300);
    return () => clearTimeout(h);
  }, [text, search.q, search.tab, navigate]);

  useEffect(() => inputRef.current?.focus(), []);

  const close = () => {
    if (canGoBack) router.history.back();
    else void navigate({ to: "/discover" });
  };
  const setTab = (next: SearchTab) => {
    void navigate({ to: "/discover/search", search: { q: text.trim() ? text : undefined, tab: next === "people" ? undefined : next }, replace: true });
    setActive(0);
  };

  const typing = text.trim().length >= 2;
  const remote = useTabSearch(text, tab);
  const people = usePeopleResults(text, tab === "people" && !!me);
  const groups = useGroupSearch(text, tab === "groups" && !!me, area);
  const local = useMemo(() => leagueResults(d, text, tab, leagueName(d, i18n.language)), [d, text, tab, i18n.language]);

  const results: ResultItem[] = useMemo(() => {
    if (!typing) return [];
    if (tab === "groups") return groups.data ?? [];
    const seen = new Set<string>();
    return [...local, ...(tab === "people" ? (people.data ?? []) : []), ...(remote.data ?? [])].filter((r) => {
      const k = `${r.kind}:${r.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [typing, tab, local, people.data, remote.data, groups.data]);

  const recentHere = recent.filter((r) => TAB_KINDS[tab].includes(r.kind));
  const options = typing ? results : recentHere;
  useEffect(() => setActive(0), [options.length, tab]);

  const open = (r: ResultItem) => {
    setRecent(pushSearchRecent(r));
    // the Connect pickers keep their own player/club recents
    if (r.kind === "player" || r.kind === "team") pushRecent({ type: r.kind, id: r.id, name: r.name, countryIso2: r.iso2 });
    const h = hrefOf(r);
    void navigate({ to: h.to, params: h.params } as never);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (options.length ? (a + 1) % options.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (options.length ? (a - 1 + options.length) % options.length : 0));
    } else if (e.key === "Enter") {
      const o = options[active];
      if (o) {
        e.preventDefault();
        open(o);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (text) setText("");
      else close();
    }
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = document.documentElement.dir === "rtl";
    const i = SEARCH_TABS.indexOf(tab);
    let n: number;
    if (e.key === (rtl ? "ArrowLeft" : "ArrowRight")) n = i + 1;
    else if (e.key === (rtl ? "ArrowRight" : "ArrowLeft")) n = i - 1;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = SEARCH_TABS.length - 1;
    else if (e.key === "Escape") return close();
    else return;
    e.preventDefault();
    const next = SEARCH_TABS[(n + SEARCH_TABS.length) % SEARCH_TABS.length]!;
    setTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };

  const groupsLocked = tab === "groups" && !me;
  const fetching = tab === "groups" ? groups.isFetching : remote.isFetching || people.isFetching;
  const settled = tab === "groups" ? groups.settled : remote.settled;
  const failed = tab === "groups" ? groups.isError : remote.isError;
  const status = !typing || groupsLocked
    ? null
    : results.length
      ? null
      : failed
        ? t("find.error")
        : fetching || !settled
          ? t("search.searching")
          : t("find.noResults", { q: text.trim() });

  const listId = `${id}-list`;
  const backLabel = t("find.close");

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg pt-[env(safe-area-inset-top)] text-ink" data-testid="discover-search" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`}>
      <h1 id={`${id}-h`} className="sr-only">{t("find.title")}</h1>
      <div className="border-b border-line">
        <div className="mx-auto flex w-full max-w-[760px] items-center gap-1 px-2 pt-2 desk:px-4">
          <button
            type="button"
            onClick={close}
            aria-label={backLabel}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink hover:bg-surface-2"
            data-testid="discover-search-back"
          >
            <ArrowLeft aria-hidden size={22} className="rtl:-scale-x-100" />
          </button>
          <div className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full border border-line-strong/60 bg-surface px-4 focus-within:border-focus focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--focus)_22%,transparent)]">
            <MagnifyingGlass aria-hidden size={20} className="shrink-0 text-ink-muted" />
            <label htmlFor={`${id}-input`} className="sr-only">
              {t(`find.label.${tab}`)}
            </label>
            <input
              ref={inputRef}
              id={`${id}-input`}
              role="combobox"
              aria-expanded={options.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={options[active] ? `${id}-opt-${active}` : undefined}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              value={text}
              placeholder={t(`find.placeholder.${tab}`)}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              data-testid="discover-search-input"
              className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-muted/80"
              style={{ outline: "none" }} // the field around it shows focus (the global :focus-visible ring is unlayered)
            />
            {text && (
              <button
                type="button"
                onClick={() => {
                  setText("");
                  inputRef.current?.focus();
                }}
                aria-label={t("search.clear")}
                className="-me-3 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:text-ink"
              >
                <X aria-hidden size={18} />
              </button>
            )}
          </div>
        </div>
        <div role="tablist" aria-label={t("find.tabsLabel")} onKeyDown={onTabKey} className="mx-auto flex w-full max-w-[760px] gap-1 overflow-x-auto px-3 [scrollbar-width:none] desk:px-5">
          {SEARCH_TABS.map((k) => (
            <button
              key={k}
              id={`${id}-tab-${k}`}
              type="button"
              role="tab"
              aria-selected={k === tab}
              aria-controls={`${id}-panel`}
              tabIndex={k === tab ? 0 : -1}
              onClick={() => {
                setTab(k);
                inputRef.current?.focus();
              }}
              data-testid={`search-tab-${k}`}
              className={cx(
                "relative inline-flex h-11 shrink-0 items-center px-3 text-base font-medium",
                k === tab ? "text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-[3px] after:rounded-full after:bg-brand" : "text-ink-muted hover:text-ink",
              )}
            >
              {t(`find.tabs.${k}`)}
            </button>
          ))}
        </div>
      </div>

      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[760px] px-2 py-3 desk:px-4">
          {!typing && recentHere.length > 0 && (
            <div className="flex items-center justify-between px-2 pb-1">
              <h2 className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted">
                <ClockCounterClockwise aria-hidden size={16} />
                {t("search.recent")}
              </h2>
              <button
                type="button"
                className="min-h-11 px-2 text-sm font-medium text-ink-muted hover:text-ink"
                onClick={() => {
                  clearSearchRecent();
                  setRecent([]);
                  inputRef.current?.focus();
                }}
                data-testid="clear-recent"
              >
                {t("search.clearRecent")}
              </button>
            </div>
          )}
          {!typing && recentHere.length === 0 && !groupsLocked && <p className="px-2 py-4 text-base text-ink-muted">{t(`find.hint.${tab}`)}</p>}
          {groupsLocked ? (
            <div className="flex flex-col items-start gap-3 px-2 py-4">
              <p className="text-base text-ink-muted">{t("find.groupsSignIn")}</p>
              <Link to="/auth/login" search={{ next: "/discover/search?tab=groups" }} className="inline-flex min-h-11 items-center font-semibold text-brand underline-offset-4 hover:underline">
                {t("find.signIn")}
              </Link>
            </div>
          ) : (
            <ul id={listId} role="listbox" aria-label={t(`find.label.${tab}`)} className="flex flex-col" data-testid={typing ? "search-results" : "search-recent"}>
              {options.map((r, i) => (
                <li
                  key={`${r.kind}-${r.id}`}
                  id={`${id}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  data-testid="search-result"
                  data-kind={r.kind}
                  onPointerDown={(e) => e.preventDefault()}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => open(r)}
                  className={cx("flex min-h-16 cursor-pointer items-center gap-3 rounded-md px-2", i === active ? "bg-surface-2" : "")}
                >
                  <ResultMark r={r} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-medium text-ink">
                      <bdi>{displayName(r.name)}</bdi>
                    </span>
                    <span className="flex items-center gap-1.5 truncate text-sm text-ink-muted">
                      <span className="shrink-0">{t(`find.kind.${r.kind}`)}</span>
                      {r.sub && (
                        <>
                          <span aria-hidden>·</span>
                          <bdi className="truncate">{r.sub}</bdi>
                        </>
                      )}
                    </span>
                  </span>
                  <Flag iso2={r.iso2} className="text-lg" />
                </li>
              ))}
            </ul>
          )}
          {status && (
            <p role="status" className="px-2 py-4 text-base text-ink-muted" data-testid="search-status">
              {status}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
