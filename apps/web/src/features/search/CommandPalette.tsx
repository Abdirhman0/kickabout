// Command palette (§11.5): cmdk dialog, grouped /api/search results, prefix filters, keyboard model.
import "flag-icons/css/flag-icons.min.css";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Command } from "cmdk";
import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { PREFIXES, parsePrefix, type SearchHit, type SearchResponse } from "@pw/contracts";
import { LiveDot, Monogram, TeamCrest, cx } from "@pw/ui";
import { get, qs } from "../../lib/api.ts";
import { usePalette, usePaletteTargets } from "../../lib/stores.ts";
import { itemValue, nextGroupValue, resolveAction, type PaletteAction } from "./palette.ts";

export const DEBOUNCE_MS = 120;

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/** Location for geo-sorting pitches / amateur teams — only when the user already granted it (never prompts). */
function useKnownLocation() {
  const [loc, setLoc] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    let alive = true;
    void navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((p) => {
        if (p.state === "granted")
          navigator.geolocation.getCurrentPosition((pos) => alive && setLoc({ lat: Math.round(pos.coords.latitude * 1000) / 1000, lng: Math.round(pos.coords.longitude * 1000) / 1000 }));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return loc;
}

function HitIcon({ hit }: { hit: SearchHit }) {
  if (hit.type === "country" && hit.countryIso2) return <span aria-hidden className={`fi fi-${hit.countryIso2.toLowerCase()} rounded-[3px]`} style={{ width: 28, lineHeight: "21px" }} />;
  if (hit.type === "fixture") return <LiveDot className="mx-[10px]" />;
  if (hit.type === "team" || hit.type === "am_team") return <TeamCrest name={hit.name} size={28} />;
  return <Monogram name={hit.name} size={28} />;
}

export function CommandPalette() {
  const { t } = useTranslation("search");
  const { open, setOpen } = usePalette();
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [value, setValue] = useState("");
  const [data, setData] = useState<SearchResponse | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const q = useDebounced(input, DEBOUNCE_MS);
  const loc = useKnownLocation();
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    abort.current?.abort();
    if (!q.trim() || !parsePrefix(q).q) {
      setData(null);
      setState("idle");
      return;
    }
    const ctl = new AbortController();
    abort.current = ctl;
    setState("loading");
    get<SearchResponse>(`/search${qs({ q, limit: 5, lat: loc?.lat, lng: loc?.lng })}`)
      .then((r) => {
        if (ctl.signal.aborted) return;
        setData(r);
        setState("idle");
        const first = r.groups[0]?.hits[0];
        if (first) setValue(itemValue(r.groups[0]!.group, first));
      })
      .catch(() => !ctl.signal.aborted && setState("error"));
    return () => ctl.abort();
  }, [q, loc]);

  const prefix = useMemo(() => {
    const m = /^\s*([a-z]):/i.exec(input);
    return m && PREFIXES[m[1]!.toLowerCase()] ? m[1]!.toLowerCase() : null;
  }, [input]);

  const run = (hit: SearchHit) => {
    const targets = usePaletteTargets.getState();
    const a: PaletteAction = resolveAction(hit, { hasFlyTo: !!targets.flyToFixture });
    setOpen(false);
    switch (a.kind) {
      case "flyTo":
        targets.flyToFixture?.(hit.id);
        return;
      case "navigate":
        void navigate({ to: a.to, params: a.params, search: a.search } as never);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab" && data?.groups.length) {
      e.preventDefault();
      setValue(nextGroupValue(data.groups, value, e.shiftKey ? -1 : 1));
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-scrim/45" />
        <Dialog.Content
          className="fixed z-50 top-[10vh] start-1/2 -translate-x-1/2 rtl:translate-x-1/2 w-[640px] max-w-[calc(100vw-32px)] overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-lg animate-[ka-pop_var(--dur-quick)_var(--motion-out)] motion-reduce:animate-none"
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">{t("title")}</Dialog.Title>
          <Command label={t("title")} shouldFilter={false} value={value} onValueChange={setValue} onKeyDown={onKeyDown} loop>
            <div className="flex items-center gap-3 border-b border-line px-4">
              <MagnifyingGlass size={22} aria-hidden className="shrink-0 text-ink-muted" />
              {prefix && (
                <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-brand-soft px-2.5 text-sm font-medium text-brand" data-testid="palette-prefix">
                  {t("filterActive", { label: t(`groups.${prefix === "p" ? "players" : prefix === "t" ? "teams" : prefix === "l" ? "leagues" : prefix === "c" ? "countries" : "moments"}`) })}
                </span>
              )}
              <Command.Input
                autoFocus
                value={input}
                onValueChange={setInput}
                placeholder={t("placeholder")}
                className="h-14 w-full bg-transparent text-lg text-ink outline-none placeholder:text-ink-muted/80"
                data-testid="palette-input"
              />
            </div>
            <Command.List className="max-h-[min(460px,60vh)] overflow-auto p-2" data-testid="palette-list">
              {state === "loading" && !data && <Command.Loading><p className="p-3 text-base text-ink-muted">{t("loading")}</p></Command.Loading>}
              {state === "error" && <p role="alert" className="p-3 text-base text-ink">{t("error")}</p>}
              {q.trim() && state === "idle" && data && data.groups.length === 0 && <p className="p-4 text-base text-ink-muted">{t("empty")}</p>}
              {!q.trim() && <p className="p-3 text-sm text-ink-muted">{t("prefixHint")}</p>}
              {data?.groups.map((g) => (
                <Command.Group
                  key={g.group}
                  heading={t(`groups.${g.group}`)}
                  className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-sm [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-muted"
                  data-testid={`palette-group-${g.group}`}
                >
                  {g.hits.map((h) => (
                    <Command.Item
                      key={itemValue(g.group, h)}
                      value={itemValue(g.group, h)}
                      onSelect={() => run(h)}
                      className={cx("flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-2.5 text-base text-ink-muted", "data-[selected=true]:bg-surface-2 data-[selected=true]:text-ink")}
                      data-testid="palette-item"
                    >
                      <HitIcon hit={h} />
                      <span className="truncate font-medium text-ink"><bdi>{h.name}</bdi></span>
                      {h.subtitle && <span className="truncate text-sm text-ink-muted"><bdi>{h.subtitle}</bdi></span>}
                      <span className="ms-auto flex shrink-0 items-center gap-2 text-sm text-ink-muted">
                        {h.isLive && <span className="font-semibold text-live">{t("live")}</span>}
                        {h.distanceKm !== null && <span className="tabular">{t("distanceKm", { km: h.distanceKm })}</span>}
                        {h.type === "coach" && <span>{t("types.coach")}</span>}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            </Command.List>
            <div className="hidden h-10 items-center border-t border-line px-4 text-sm text-ink-muted desk:flex">{t("hint")}</div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
