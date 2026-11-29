// Command palette (§11.5): cmdk dialog, grouped /api/search results, prefix filters, keyboard model.
import "flag-icons/css/flag-icons.min.css";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Command } from "cmdk";
import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { PREFIXES, parsePrefix, type SearchHit, type SearchResponse } from "@pw/contracts";
import { LiveDot, Monogram, cx } from "@pw/ui";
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
  if (hit.type === "country" && hit.countryIso2) return <span aria-hidden className={`fi fi-${hit.countryIso2.toLowerCase()} rounded-[2px]`} style={{ width: 20 }} />;
  if (hit.type === "fixture") return <LiveDot className="mx-[7px]" />;
  return <Monogram name={hit.name} size={20} />;
}

export function CommandPalette() {
  const { t } = useTranslation("search");
  const { open, setOpen } = usePalette();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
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
    const inExplore = pathname === "/explore";
    const a: PaletteAction = resolveAction(hit, { inExplore, hasFocusGraph: !!targets.focusGraphNode, hasFlyTo: !!targets.flyToFixture });
    setOpen(false);
    switch (a.kind) {
      case "flyTo":
        targets.flyToFixture?.(hit.id);
        return;
      case "focusGraph":
        targets.focusGraphNode?.(hit.id);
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
        <Dialog.Overlay className="fixed inset-0 bg-bg-0/70 z-50" />
        <Dialog.Content
          className="fixed z-50 top-[12vh] start-1/2 -translate-x-1/2 rtl:translate-x-1/2 w-[640px] max-w-[calc(100vw-32px)] bg-bg-1 border border-line rounded-lg"
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">{t("title")}</Dialog.Title>
          <Command label={t("title")} shouldFilter={false} value={value} onValueChange={setValue} onKeyDown={onKeyDown} loop>
            <div className="flex items-center gap-2 px-4 border-b border-line">
              <Search size={16} strokeWidth={1.5} aria-hidden className="text-text-lo shrink-0" />
              {prefix && (
                <span className="shrink-0 h-5 px-1.5 rounded-sm border border-turf/40 text-turf text-[12px] inline-flex items-center" data-testid="palette-prefix">
                  {t("filterActive", { label: t(`groups.${prefix === "p" ? "players" : prefix === "t" ? "teams" : prefix === "l" ? "leagues" : prefix === "c" ? "countries" : "moments"}`) })}
                </span>
              )}
              <Command.Input
                autoFocus
                value={input}
                onValueChange={setInput}
                placeholder={t("placeholder")}
                className="w-full h-12 bg-transparent outline-none text-[16px]"
                data-testid="palette-input"
              />
            </div>
            <Command.List className="max-h-[420px] overflow-auto p-2" data-testid="palette-list">
              {state === "loading" && !data && <Command.Loading><p className="p-3 text-text-lo text-[13px]">{t("loading")}</p></Command.Loading>}
              {state === "error" && <p className="p-3 text-text-md text-[13px]">{t("error")}</p>}
              {q.trim() && state === "idle" && data && data.groups.length === 0 && <p className="p-4 text-text-md">{t("empty")}</p>}
              {!q.trim() && <p className="p-3 text-text-lo text-[12px]">{t("prefixHint")}</p>}
              {data?.groups.map((g) => (
                <Command.Group
                  key={g.group}
                  heading={t(`groups.${g.group}`)}
                  className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.04em] [&_[cmdk-group-heading]]:text-text-lo"
                  data-testid={`palette-group-${g.group}`}
                >
                  {g.hits.map((h) => (
                    <Command.Item
                      key={itemValue(g.group, h)}
                      value={itemValue(g.group, h)}
                      onSelect={() => run(h)}
                      className={cx("flex items-center gap-3 h-10 px-2 rounded-sm cursor-pointer text-[14px]", "data-[selected=true]:bg-bg-2 data-[selected=true]:text-text-hi text-text-md")}
                      data-testid="palette-item"
                    >
                      <HitIcon hit={h} />
                      <span className="truncate text-text-hi">{h.name}</span>
                      {h.subtitle && <span className="truncate text-text-lo text-[13px]">{h.subtitle}</span>}
                      <span className="ms-auto flex items-center gap-2 shrink-0 text-[12px] text-text-lo">
                        {h.isLive && <span className="text-live font-display uppercase tracking-[0.08em]">{t("live")}</span>}
                        {h.distanceKm !== null && <span className="font-mono">{t("distanceKm", { km: h.distanceKm })}</span>}
                        {h.type === "coach" && <span>{t("types.coach")}</span>}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            </Command.List>
            <div className="border-t border-line px-4 h-8 flex items-center text-[12px] text-text-lo">{t("hint")}</div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
