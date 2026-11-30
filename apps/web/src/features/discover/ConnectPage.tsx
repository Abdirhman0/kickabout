// "How are they connected?" (PLAN_V2 §4.2): two pickers → shortest chain of team-mates, alternatives as tabs, share link.
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { m } from "motion/react";
import { ArrowsClockwise, ArrowsLeftRight, LinkSimple, Path, ShareNetwork, X } from "@phosphor-icons/react";
import type { ConnectNode, ConnectPath, DiscoverPlayer, DiscoverTeam } from "@pw/contracts";
import { Button, Card, cx, IconButton, Skeleton, Tabs, toast } from "@pw/ui";
import { ApiError, get } from "../../lib/api.ts";
import { Page } from "../../shell/Page.tsx";
import { displayName, useConnect, useFeatured, type EntityKind } from "./api.ts";
import { Chain } from "./Chain.tsx";
import { EntitySearch, type PickedEntity } from "./EntitySearch.tsx";
import { ClubMark, Flag, PlayerMark } from "./ui.tsx";

export type ConnectSearch = { from?: string; to?: string; hops?: number };

type Slot = { type: EntityKind; id: string; name: string; countryIso2: string | null; logoUrl?: string | null };

/** Name + kind for an id that came from the URL (shared link, "Connect with another player"). */
function useSlot(id: string | undefined, fromResult: ConnectNode | undefined): { slot: Slot | null; pending: boolean } {
  const q = useQuery({
    queryKey: ["discover", "entity", id],
    enabled: !!id && !fromResult,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<Slot | null> => {
      try {
        const p = await get<DiscoverPlayer>(`/discover/players/${id}`);
        return { type: "player", id: p.id, name: p.name, countryIso2: p.nationalityIso2 };
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 404) throw e;
      }
      const t = await get<DiscoverTeam>(`/discover/teams/${id}`);
      return { type: "team", id: t.id, name: t.name, countryIso2: t.countryIso2, logoUrl: t.logoUrl };
    },
  });
  if (!id) return { slot: null, pending: false };
  if (fromResult)
    return {
      slot:
        fromResult.type === "player"
          ? { type: "player", id, name: fromResult.name, countryIso2: fromResult.nationalityIso2 }
          : { type: "team", id, name: fromResult.name, countryIso2: fromResult.countryIso2, logoUrl: fromResult.logoUrl },
      pending: false,
    };
  return { slot: q.data ?? null, pending: q.isPending };
}

function SlotCard({ slot, onClear, side }: { slot: Slot; onClear: () => void; side: "from" | "to" }) {
  const { t } = useTranslation("discover");
  return (
    <m.div
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex h-16 items-center gap-3 rounded-lg border border-line-strong/60 bg-surface px-3 shadow-sm"
      data-testid={`connect-slot-${side}`}
    >
      {slot.type === "player" ? <PlayerMark id={slot.id} name={slot.name} size={40} /> : <ClubMark id={slot.id} name={slot.name} logoUrl={slot.logoUrl} size={36} />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-ink">
          <bdi>{displayName(slot.name)}</bdi>
        </p>
        <p className="flex items-center gap-1.5 text-sm text-ink-muted">
          <Flag iso2={slot.countryIso2} />
          {t(slot.type === "team" ? "search.kindClub" : "search.kindPlayer")}
        </p>
      </div>
      <IconButton label={t("connect.change", { name: displayName(slot.name) })} icon={<X size={18} />} onClick={onClear} />
    </m.div>
  );
}

function Picker({ side, slot, pending, onPick, onClear }: { side: "from" | "to"; slot: Slot | null; pending: boolean; onPick: (p: PickedEntity) => void; onClear: () => void }) {
  const { t } = useTranslation("discover");
  const label = t(side === "from" ? "connect.fromLabel" : "connect.toLabel");
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1.5 text-sm font-medium text-ink-muted" aria-hidden>
        {label}
      </p>
      {pending ? (
        <Skeleton className="h-16 w-full" rounded="lg" />
      ) : slot ? (
        <SlotCard slot={slot} onClear={onClear} side={side} />
      ) : (
        <EntitySearch
          label={label}
          placeholder={t("connect.pickerPlaceholder")}
          kinds={["player", "team"]}
          onPick={onPick}
          testId={`connect-${side}`}
          size="md"
        />
      )}
    </div>
  );
}

function ResultSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-6 desk:flex-row desk:items-start">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3 desk:flex-1 desk:flex-col">
          <Skeleton className="size-14" rounded="full" />
          <Skeleton className="h-4 w-28" />
        </div>
      ))}
    </div>
  );
}

function share(url: string, title: string, copied: string) {
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
  if (nav.share && matchMedia("(pointer: coarse)").matches) {
    void nav.share({ url, title }).catch(() => undefined);
    return;
  }
  void navigator.clipboard?.writeText(url).then(
    () => toast.success(copied),
    () => toast(url),
  );
}

export function ConnectPage() {
  const { t } = useTranslation("discover");
  const search = useSearch({ strict: false }) as ConnectSearch;
  const navigate = useNavigate();
  const hops = search.hops ?? 6;
  const q = useConnect(search.from, search.to, hops);
  const featured = useFeatured();
  const [tab, setTab] = useState("0");

  const from = useSlot(search.from, q.data?.from);
  const to = useSlot(search.to, q.data?.to);

  const set = (next: ConnectSearch) => {
    setTab("0");
    void navigate({ to: "/discover/connect", search: { from: next.from, to: next.to, hops: next.hops && next.hops !== 6 ? next.hops : undefined }, replace: false });
  };
  const pick = (side: "from" | "to") => (p: PickedEntity) => set({ ...search, [side]: p.id, hops: undefined });

  const paths: ConnectPath[] = useMemo(() => (q.data?.path ? [q.data.path, ...q.data.alternatives] : []), [q.data]);
  const both = !!search.from && !!search.to;
  const shareUrl = typeof window !== "undefined" ? window.location.href : "";
  const fromName = from.slot ? displayName(from.slot.name) : "";
  const toName = to.slot ? displayName(to.slot.name) : "";

  return (
    <Page title={t("connect.title")} lead={t("connect.lead")} width="lg" back={{ to: "/discover", label: t("common.backToDiscover") }}>
      <Card className="p-4 desk:p-6">
        <div className="flex flex-col gap-3 desk:flex-row desk:items-end">
          <Picker side="from" slot={from.slot} pending={from.pending} onPick={pick("from")} onClear={() => set({ ...search, from: undefined })} />
          <div className="flex justify-center desk:pb-2.5">
            <IconButton
              label={t("connect.swap")}
              icon={<ArrowsLeftRight size={20} className="rotate-90 desk:rotate-0" />}
              variant="secondary"
              disabled={!search.from && !search.to}
              onClick={() => set({ from: search.to, to: search.from, hops: search.hops })}
              data-testid="connect-swap"
            />
          </div>
          <Picker side="to" slot={to.slot} pending={to.pending} onPick={pick("to")} onClear={() => set({ ...search, to: undefined })} />
        </div>
      </Card>

      {both && (
        <section className="mt-6" aria-live="polite" aria-busy={q.isFetching || undefined} data-testid="connect-result">
          <Card className="overflow-hidden p-4 desk:p-6">
            {q.isPending ? (
              <>
                <span className="sr-only">{t("connect.searching")}</span>
                <Skeleton className="mb-6 h-10 w-64" />
                <ResultSkeleton />
              </>
            ) : q.isError ? (
              <div role="alert" className="flex flex-col items-start gap-3">
                {q.error instanceof ApiError && q.error.status < 500 ? (
                  <>
                    <p className="text-lg font-semibold text-ink">{t("common.notFoundTitle")}</p>
                    <p className="text-base text-ink-muted">{t("common.notFound")}</p>
                  </>
                ) : (
                  <>
                    <p className="text-lg font-semibold text-ink">{t("common.errorTitle")}</p>
                    <p className="text-base text-ink-muted">{t("connect.error")}</p>
                    <Button onClick={() => void q.refetch()} iconStart={<ArrowsClockwise size={18} />}>
                      {t("common.retry")}
                    </Button>
                  </>
                )}
              </div>
            ) : q.data.found && paths.length ? (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
                  <div className="flex items-end gap-4">
                    <span className="font-score text-[4.5rem] font-extrabold leading-[0.8] text-brand tabular" dir="ltr" data-testid="connect-hops">
                      {q.data.hops}
                    </span>
                    <div className="pb-1">
                      <p className="text-xl font-semibold text-ink">{t("connect.hops", { count: q.data.hops ?? 0 })}</p>
                      <p className="text-base text-ink-muted">
                        <bdi>{fromName}</bdi> <span aria-hidden>↔</span>
                        <span className="sr-only">{t("connect.and")}</span> <bdi>{toName}</bdi>
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    iconStart={<ShareNetwork size={18} />}
                    onClick={() => share(shareUrl, t("connect.shareTitle", { from: fromName, to: toName }), t("connect.copied"))}
                    data-testid="connect-share"
                  >
                    {t("connect.share")}
                  </Button>
                </div>
                {paths.length > 1 ? (
                  <Tabs
                    label={t("connect.routes")}
                    value={tab}
                    onValueChange={setTab}
                    items={paths.map((p, i) => ({
                      value: String(i),
                      label: i === 0 ? t("connect.routeMain") : t("connect.routeAlt", { n: i + 1 }),
                      "data-testid": `connect-tab-${i}`,
                      content: <Chain path={p} label={t("connect.chainLabel", { from: fromName, to: toName })} />,
                    }))}
                  />
                ) : (
                  <Chain path={paths[0]!} label={t("connect.chainLabel", { from: fromName, to: toName })} />
                )}
                <p className="mt-4 text-sm text-ink-muted">
                  {t("connect.how")} {t("common.source")}
                </p>
              </>
            ) : (
              <NoPath reason={q.data.reason} hops={hops} onMore={() => set({ ...search, hops: 8 })} />
            )}
          </Card>
        </section>
      )}

      <section className="mt-10" aria-labelledby="pairs-h">
        <h2 id="pairs-h" className="text-lg font-semibold text-ink">
          {t("connect.tryPairs")}
        </h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="connect-pairs">
          {featured.isPending
            ? [0, 1, 2].map((i) => (
                <li key={i}>
                  <Skeleton className="h-14 w-full" rounded="lg" />
                </li>
              ))
            : (featured.data?.pairs ?? []).map((p) => {
                const on = p.from.id === search.from && p.to.id === search.to;
                return (
                  <li key={`${p.from.id}-${p.to.id}`}>
                    <Link
                      to="/discover/connect"
                      search={{ from: p.from.id, to: p.to.id }}
                      aria-current={on || undefined}
                      data-testid="connect-pair"
                      className={cx(
                        "flex min-h-14 items-center gap-2 rounded-lg border px-3.5 py-2 text-base transition-colors",
                        on ? "border-brand bg-brand-soft text-ink" : "border-line bg-surface text-ink hover:border-line-strong",
                      )}
                    >
                      <LinkSimple aria-hidden size={18} className="shrink-0 text-brand" />
                      <span className="min-w-0">
                        <bdi className="font-medium">{displayName(p.from.name)}</bdi>
                        <span className="px-1.5 text-ink-muted" aria-hidden>
                          ↔
                        </span>
                        <span className="sr-only"> {t("connect.and")} </span>
                        <bdi className="font-medium">{displayName(p.to.name)}</bdi>
                      </span>
                    </Link>
                  </li>
                );
              })}
        </ul>
      </section>
    </Page>
  );
}

function NoPath({ reason, hops, onMore }: { reason: string | null; hops: number; onMore: () => void }) {
  const { t } = useTranslation("discover");
  const key = reason === "same_entity" ? "same" : reason === "no_career_data" ? "noData" : "noPath";
  return (
    <div role="status" className="flex flex-col items-start gap-3 py-4" data-testid="connect-none">
      <span aria-hidden className="inline-flex size-11 items-center justify-center rounded-full bg-surface-2 text-ink-muted">
        <Path size={22} weight="duotone" />
      </span>
      <p className="text-lg font-semibold text-ink">{t(`connect.none.${key}.title`, { hops })}</p>
      <p className="max-w-[56ch] text-base text-ink-muted">{t(`connect.none.${key}.text`)}</p>
      {key === "noPath" && hops < 8 && (
        <Button variant="brand" onClick={onMore} data-testid="connect-more">
          {t("connect.none.noPath.action")}
        </Button>
      )}
    </div>
  );
}
