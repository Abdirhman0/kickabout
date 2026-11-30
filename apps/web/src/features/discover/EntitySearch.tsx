// Player/club search box (WAI-ARIA combobox + listbox). Used by the Discover hero and the Connect pickers.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ClockCounterClockwise, MagnifyingGlass, X } from "@phosphor-icons/react";
import type { SearchHit } from "@pw/contracts";
import { cx, Monogram, TeamCrest } from "@pw/ui";
import { clearRecent, displayName, readRecent, useEntitySearch, type EntityKind, type RecentEntity } from "./api.ts";
import { Flag } from "./ui.tsx";

export type PickedEntity = { type: EntityKind; id: string; name: string; countryIso2: string | null; subtitle?: string | null };

type Option = PickedEntity & { recent?: boolean };

const toOption = (h: SearchHit): Option => ({ type: h.type === "team" ? "team" : "player", id: h.id, name: h.name, countryIso2: h.countryIso2, subtitle: h.subtitle });

function OptionMark({ o, size }: { o: Option; size: number }) {
  return o.type === "team" ? <TeamCrest name={o.name} size={size} /> : <Monogram name={displayName(o.name)} size={size} />;
}

export function EntitySearch({
  label,
  placeholder,
  kinds,
  onPick,
  size = "md",
  showRecent = false,
  autoFocus,
  testId = "entity-search",
  leading,
  hideLabel = true,
}: {
  label: string;
  placeholder: string;
  kinds: EntityKind[];
  onPick: (e: PickedEntity) => void;
  size?: "lg" | "md";
  showRecent?: boolean;
  autoFocus?: boolean;
  testId?: string;
  leading?: ReactNode;
  hideLabel?: boolean;
}) {
  const { t } = useTranslation("discover");
  const id = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<RecentEntity[]>(() => (showRecent ? readRecent() : []));
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const search = useEntitySearch(text, kinds);

  const typing = text.trim().length >= 2;
  const options: Option[] = useMemo(() => {
    if (typing) return (search.data ?? []).map(toOption).filter((o) => kinds.includes(o.type));
    return showRecent ? recent.filter((r) => kinds.includes(r.type)).map((r) => ({ ...r, recent: true })) : [];
  }, [typing, search.data, showRecent, recent, kinds]);

  useEffect(() => setActive(0), [options]);

  // close on outside pointer
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const pick = (o: Option) => {
    setOpen(false);
    setText("");
    onPick({ type: o.type, id: o.id, name: o.name, countryIso2: o.countryIso2, subtitle: o.subtitle });
    if (showRecent) setRecent(readRecent());
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (options.length ? (a + 1) % options.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (options.length ? (a - 1 + options.length) % options.length : 0));
    } else if (e.key === "Enter") {
      const o = options[active];
      if (open && o) {
        e.preventDefault();
        pick(o);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else setText("");
    }
  };

  const listId = `${id}-list`;
  const showList = open && (options.length > 0 || typing);
  const lg = size === "lg";
  const status = !typing
    ? null
    : search.isError
      ? t("search.error")
      : search.isFetching && !search.data
        ? t("search.searching")
        : search.settled && !search.isFetching && options.length === 0
          ? t("search.noResults", { q: text.trim() })
          : null;

  return (
    <div ref={wrapRef} className="relative" data-testid={testId}>
      <label htmlFor={`${id}-input`} className={hideLabel ? "sr-only" : "mb-1.5 block text-sm font-medium text-ink"}>
        {label}
      </label>
      <div
        className={cx(
          "flex items-center gap-3 rounded-lg border bg-surface transition-[border-color,box-shadow] duration-[var(--dur-quick)]",
          "border-line-strong/60 focus-within:border-focus focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--focus)_22%,transparent)]",
          lg ? "h-16 px-5 shadow-md" : "h-12 px-3.5",
        )}
      >
        {leading ?? <MagnifyingGlass aria-hidden size={lg ? 24 : 20} className="shrink-0 text-ink-muted" />}
        <input
          ref={inputRef}
          id={`${id}-input`}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && options[active] ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={text}
          placeholder={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
          data-testid={`${testId}-input`}
          className={cx("min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-muted/80", lg ? "text-xl" : "text-base")}
        />
        {text && (
          <button
            type="button"
            onClick={() => {
              setText("");
              inputRef.current?.focus();
            }}
            aria-label={t("search.clear")}
            className="relative -me-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink"
          >
            <X aria-hidden size={18} />
          </button>
        )}
      </div>
      {showList && (
        <div
          className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-lg border border-line bg-surface shadow-lg animate-[ka-pop_var(--dur-quick)_var(--motion-out)] motion-reduce:animate-none"
        >
          {!typing && options.length > 0 && (
            <div className="flex items-center justify-between px-4 pt-3 pb-1">
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted">
                <ClockCounterClockwise aria-hidden size={16} />
                {t("search.recent")}
              </span>
              <button
                type="button"
                className="min-h-11 px-2 text-sm font-medium text-ink-muted hover:text-ink"
                onClick={() => {
                  clearRecent();
                  setRecent([]);
                  inputRef.current?.focus();
                }}
              >
                {t("search.clearRecent")}
              </button>
            </div>
          )}
          <ul id={listId} role="listbox" aria-label={label} className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
            {options.map((o, i) => (
              <li
                key={`${o.type}-${o.id}`}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                data-testid="entity-option"
                data-type={o.type}
                onPointerDown={(e) => e.preventDefault()}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(o)}
                className={cx("flex min-h-14 cursor-pointer items-center gap-3 rounded-md px-2.5", i === active ? "bg-surface-2" : "")}
              >
                <OptionMark o={o} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium text-ink">
                    <bdi>{displayName(o.name)}</bdi>
                  </span>
                  <span className="flex items-center gap-1.5 truncate text-sm text-ink-muted">
                    <span>{t(o.type === "team" ? "search.kindClub" : "search.kindPlayer")}</span>
                    {o.subtitle && (
                      <>
                        <span aria-hidden className="text-line-strong">
                          /
                        </span>
                        <bdi className="truncate">{o.subtitle}</bdi>
                      </>
                    )}
                  </span>
                </span>
                <Flag iso2={o.countryIso2} className="text-lg" />
              </li>
            ))}
          </ul>
          {status && (
            <p role="status" className="px-4 pb-4 pt-1 text-base text-ink-muted">
              {status}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
