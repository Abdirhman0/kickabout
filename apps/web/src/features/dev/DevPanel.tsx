import { useEffect, useMemo, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Play, RefreshCw, Square, X } from "lucide-react";
import { EVENT_TYPES, type BudgetStatus, type ReplaySources, type SimMoment } from "@pw/contracts";
import { Button, Chip, cx, EmptyState, ErrorState, LoadingState, ReplayBadge } from "@pw/ui";
import { ApiError, del, get, post } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";
import { useDevPanel, useToasts } from "../../lib/stores.ts";
import { realtime } from "../../lib/ws.ts";

const keys = { budget: ["dev", "budget"] as const, sources: ["dev", "replay-sources"] as const, sim: ["dev", "sim"] as const };
export const FETCH_CALLS = { live: 2, scores: 1, reference: 1 } as const;
export const SPEEDS = [1, 6, 10, 60] as const;

/** ms until the next 00:00 UTC (budget reset). */
export function msUntilReset(resetsAt: string | null, now = Date.now()): number {
  const target = resetsAt ? Date.parse(resetsAt) : Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);
  return Math.max(0, target - now);
}
export const fmtCountdown = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** Why a fetch button is disabled (null = enabled). */
export function fetchBlock(b: BudgetStatus | undefined, calls: number): "noKey" | "budget" | "loading" | null {
  if (!b) return "loading";
  if (!b.providerConfigured) return "noKey";
  const manual = b.pools.find((p) => p.pool === "manual");
  if (!manual || manual.exhausted || manual.limit - manual.used - manual.reserved < calls) return "budget";
  return null;
}

function useCountdown(resetsAt: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return fmtCountdown(msUntilReset(resetsAt, now));
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 py-4 border-b border-line">
      <div className="flex items-center justify-between">
        <h3 className="font-display uppercase tracking-[0.04em] text-[16px] text-text-hi">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function WithTip({ tip, children }: { tip: string | null; children: ReactNode }) {
  if (!tip) return <>{children}</>;
  return (
    <Tooltip.Root delayDuration={150}>
      <Tooltip.Trigger asChild>
        <span tabIndex={0} className="inline-flex rounded-sm focus-visible:outline-2 focus-visible:outline-turf">{children}</span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content sideOffset={6} className="z-[70] max-w-[240px] bg-bg-2 border border-line rounded-sm px-2 py-1 text-[12px] text-text-hi">
          {tip}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function BudgetMeter({ b }: { b: BudgetStatus }) {
  const { t } = useTranslation("dev");
  const countdown = useCountdown(b.resetsAt);
  return (
    <div className="flex flex-col gap-3" data-testid="dev-budget">
      {b.pools.map((p) => {
        const pct = p.limit ? Math.min(100, (p.used / p.limit) * 100) : 0;
        const res = p.limit ? Math.min(100 - pct, (p.reserved / p.limit) * 100) : 0;
        return (
          <div key={p.pool}>
            <div className="flex items-center text-[13px]">
              <span className="text-text-md">{t(`pool.${p.pool}`)}</span>
              {p.exhausted && <Chip tone="live" className="ms-2">{t("budget.exhausted")}</Chip>}
              <span className="ms-auto font-mono text-text-hi" dir="ltr">
                {p.used}/{p.limit}
                {p.reserved > 0 && <span className="text-warn"> +{p.reserved}</span>}
              </span>
            </div>
            <div className="mt-1 h-1.5 bg-bg-2 flex" dir="ltr" role="meter" aria-valuemin={0} aria-valuemax={p.limit} aria-valuenow={p.used} aria-label={t(`pool.${p.pool}`)}>
              <div className={cx(p.exhausted ? "bg-live" : "bg-text-hi")} style={{ width: `${pct}%` }} />
              <div className="bg-warn/60" style={{ width: `${res}%` }} />
            </div>
          </div>
        );
      })}
      <div className="flex items-center text-[13px] text-text-md">
        <span>{t("budget.total")}</span>
        <span className="ms-2 font-mono text-text-hi" dir="ltr">{b.totalUsed}/{b.totalLimit}</span>
        <span className="ms-auto">{t("budget.resetIn")}</span>
        <span className="ms-2 font-mono text-text-hi" dir="ltr" data-testid="dev-reset">{countdown}</span>
      </div>
      {!b.providerConfigured && (
        <p className="text-[13px] text-warn border border-warn/40 rounded-sm px-2 py-1.5" data-testid="dev-nokey">{t("noProviderKey")}</p>
      )}
    </div>
  );
}

function errText(t: (k: string, o?: Record<string, unknown>) => string, e: unknown) {
  return e instanceof ApiError ? t("error.api", { code: e.code, message: e.message }) : t("error.generic");
}

/** Dev Panel (§1.4) — VITE_DEV_TOOLS=true and admin only. */
export function DevPanel() {
  const { t } = useTranslation("dev");
  const { open, setOpen } = useDevPanel();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const toast = useToasts((s) => s.push);
  const admin = me?.role === "admin";

  const budget = useQuery({ queryKey: keys.budget, queryFn: () => get<BudgetStatus>("/dev/budget"), enabled: admin, refetchInterval: 15_000 });
  const sources = useQuery({ queryKey: keys.sources, queryFn: () => get<ReplaySources>("/dev/replay/sources"), enabled: admin, staleTime: 60_000 });
  // Sim job queue: no dedicated endpoint → derived from clip states of GET /sim/moments
  const sim = useQuery({ queryKey: keys.sim, queryFn: () => get<SimMoment[]>("/sim/moments?limit=500"), enabled: admin, refetchInterval: 10_000, retry: 0 });
  const simCounts = useMemo(() => {
    const c = { queued: 0, processing: 0, ready: 0, failed: 0 };
    for (const m of sim.data ?? []) if (m.clip) c[m.clip.status]++;
    return c;
  }, [sim.data]);

  // live updates from the dev room
  useEffect(() => {
    if (!admin) return;
    return realtime.subscribe("dev", (m) => {
      if (m.kind === "snapshot") qc.setQueryData(keys.budget, m.data as BudgetStatus);
      else if (m.envelope.type === EVENT_TYPES.devBudget) qc.setQueryData(keys.budget, m.envelope.payload as BudgetStatus);
      else if (m.envelope.type === EVENT_TYPES.devAlert) {
        const p = m.envelope.payload as { kind?: string; message?: string };
        toast({ tone: "warn", title: t("alert.title"), body: p.message ?? p.kind ?? "" });
        void qc.invalidateQueries({ queryKey: keys.budget });
      }
    });
  }, [admin, qc, t, toast]);

  const onDone = (msg: string) => {
    toast({ tone: "turf", title: msg });
    void qc.invalidateQueries({ queryKey: keys.budget });
  };
  const onErr = (e: unknown) => toast({ tone: "warn", title: t("error.title"), body: errText(t, e) });

  const fetchM = useMutation({ mutationFn: (kind: keyof typeof FETCH_CALLS) => post<{ jobId: string }>("/dev/fetch", { kind, params: {} }), onSuccess: () => onDone(t("fetch.queued")), onError: onErr });

  // showcase window
  const [start, setStart] = useState(() => {
    const d = new Date(Date.now() + 5 * 60_000);
    d.setSeconds(0, 0);
    const off = d.getTimezoneOffset() * 60_000;
    return new Date(d.getTime() - off).toISOString().slice(0, 16);
  });
  const [duration, setDuration] = useState(15);
  const showcase = useMutation({
    mutationFn: () => post("/dev/showcase", { startUtc: new Date(start).toISOString(), durationMin: duration }),
    onSuccess: () => onDone(t("showcase.scheduled")),
    onError: onErr,
  });
  const cancelShowcase = useMutation({ mutationFn: (id: string) => del(`/dev/showcase/${id}`), onSuccess: () => onDone(t("showcase.cancelled")), onError: onErr });

  // replay
  const [replayKey, setReplayKey] = useState("");
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(6);
  const options = useMemo(
    () => [
      ...(sources.data?.historicalDates ?? []).map((d) => ({ key: `historical:${d}`, kind: "historical" as const, date: d, label: t("replay.historical", { date: d }) })),
      ...(sources.data?.recordedDates ?? []).map((r) => ({ key: `recorded:${r.date}`, kind: "recorded" as const, date: r.date, label: t("replay.recorded", { date: r.date, n: r.snapshots }) })),
    ],
    [sources.data, t],
  );
  const selected = options.find((o) => o.key === replayKey) ?? options[0];
  const startReplay = useMutation({
    mutationFn: () => post<{ runId: string; fixtures?: number }>("/dev/replay", { kind: selected!.kind, date: selected!.date, speed }),
    onSuccess: (r) => onDone(t("replay.started", { n: r.fixtures ?? 0 })),
    onError: onErr,
  });
  const stopReplay = useMutation({ mutationFn: (id: string) => del(`/dev/replay/${id}`), onSuccess: () => onDone(t("replay.stopped")), onError: onErr });

  const b = budget.data;
  const running = b?.replay && b.replay.status === "running" ? b.replay : null;
  const sc = b?.showcase && (b.showcase.status === "scheduled" || b.showcase.status === "active") ? b.showcase : null;
  const label = "flex flex-col gap-1 text-[12px] text-text-md";
  const input = "h-8 px-2 rounded-sm border border-line bg-bg-2 text-[13px] text-text-hi focus-visible:outline-2 focus-visible:outline-turf";

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Content
          className="fixed z-50 top-[52px] bottom-0 end-0 w-[420px] max-w-full bg-bg-1 border-s border-line overflow-auto px-4"
          aria-describedby={undefined}
          data-testid="dev-panel"
        >
          <Tooltip.Provider>
            <div className="flex items-center gap-2 py-3 border-b border-line sticky top-0 bg-bg-1 z-10">
              <Dialog.Title className="font-display uppercase tracking-[0.04em] text-[20px]">{t("title")}</Dialog.Title>
              {running && <ReplayBadge label={t("common:replay.badge")} />}
              <Dialog.Close className="ms-auto size-8 inline-flex items-center justify-center rounded-sm text-text-md hover:text-text-hi hover:bg-bg-2" aria-label={t("common:actions.close")}>
                <X size={16} strokeWidth={1.5} />
              </Dialog.Close>
            </div>
            {!admin ? (
              <EmptyState text={t("adminOnly")} />
            ) : budget.isPending ? (
              <LoadingState label={t("common:state.loading")} />
            ) : budget.isError ? (
              <ErrorState text={errText(t, budget.error)} retryLabel={t("common:state.retry")} onRetry={() => void budget.refetch()} />
            ) : (
              <>
                <Section
                  title={t("budget.title")}
                  action={
                    <Button variant="ghost" size="sm" onClick={() => void budget.refetch()} aria-label={t("refresh")}>
                      <RefreshCw size={14} strokeWidth={1.5} aria-hidden />
                    </Button>
                  }
                >
                  {b && <BudgetMeter b={b} />}
                </Section>

                <Section title={t("fetch.title")}>
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(FETCH_CALLS) as (keyof typeof FETCH_CALLS)[]).map((k) => {
                      const block = fetchBlock(b, FETCH_CALLS[k]);
                      return (
                        <WithTip key={k} tip={block ? t(`fetch.blocked.${block}`) : null}>
                          <Button size="sm" disabled={!!block || fetchM.isPending} onClick={() => fetchM.mutate(k)} data-testid={`dev-fetch-${k}`}>
                            {t(`fetch.${k}`)}
                            <span className="font-mono text-text-lo" dir="ltr">{FETCH_CALLS[k]}</span>
                          </Button>
                        </WithTip>
                      );
                    })}
                  </div>
                </Section>

                <Section title={t("showcase.title")}>
                  {sc ? (
                    <div className="flex items-center gap-2 text-[13px]">
                      <Chip tone={sc.status === "active" ? "turf" : "warn"}>{t(`showcase.status.${sc.status}`, { defaultValue: sc.status })}</Chip>
                      <span className="font-mono text-text-md" dir="ltr">{new Date(sc.startUtc).toISOString().slice(0, 16).replace("T", " ")} UTC · {sc.durationMin}′</span>
                      <span className="font-mono text-text-lo" dir="ltr">{sc.usedCalls}/{sc.reserveCalls}</span>
                      <Button size="sm" variant="danger" className="ms-auto" onClick={() => cancelShowcase.mutate(sc.id)} disabled={cancelShowcase.isPending}>
                        {t("showcase.cancel")}
                      </Button>
                    </div>
                  ) : (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        showcase.mutate();
                      }}
                    >
                      <label className={label}>
                        {t("showcase.start")}
                        <input type="datetime-local" className={input} value={start} onChange={(e) => setStart(e.target.value)} required dir="ltr" />
                      </label>
                      <label className={label}>
                        {t("showcase.duration")}
                        <input type="number" min={5} max={120} className={cx(input, "w-20")} value={duration} onChange={(e) => setDuration(Number(e.target.value))} dir="ltr" />
                      </label>
                      <Button type="submit" size="sm" disabled={showcase.isPending}>{t("showcase.schedule")}</Button>
                    </form>
                  )}
                </Section>

                <Section title={t("replay.title")}>
                  {running ? (
                    <div className="flex items-center gap-2 text-[13px]" data-testid="dev-replay-running">
                      <Chip tone="warn">{t("replay.running")}</Chip>
                      <span className="font-mono text-text-md" dir="ltr">{running.sourceDate} · {running.speed}×</span>
                      <Button size="sm" variant="danger" className="ms-auto" onClick={() => stopReplay.mutate(running.id)} disabled={stopReplay.isPending} data-testid="dev-replay-stop">
                        <Square size={14} strokeWidth={1.5} aria-hidden />
                        {t("replay.stop")}
                      </Button>
                    </div>
                  ) : !options.length ? (
                    <EmptyState text={t("replay.none")} />
                  ) : null}
                  {options.length > 0 && (
                    <div className="flex flex-wrap items-end gap-2">
                      <label className={label}>
                        {t("replay.source")}
                        <select className={input} value={selected?.key ?? ""} onChange={(e) => setReplayKey(e.target.value)} data-testid="dev-replay-source">
                          {options.map((o) => (
                            <option key={o.key} value={o.key}>{o.label}</option>
                          ))}
                        </select>
                      </label>
                      <fieldset className={label}>
                        <legend className="mb-1">{t("replay.speed")}</legend>
                        <div className="flex border border-line rounded-sm" role="radiogroup" aria-label={t("replay.speed")}>
                          {SPEEDS.map((s) => (
                            <button
                              key={s}
                              type="button"
                              role="radio"
                              aria-checked={speed === s}
                              onClick={() => setSpeed(s)}
                              data-testid={`dev-speed-${s}`}
                              className={cx("h-8 px-2.5 font-mono text-[13px]", speed === s ? "bg-bg-2 text-text-hi" : "text-text-md hover:text-text-hi")}
                              dir="ltr"
                            >
                              {s}×
                            </button>
                          ))}
                        </div>
                      </fieldset>
                      <Button size="sm" variant="primary" onClick={() => startReplay.mutate()} disabled={!selected || startReplay.isPending} data-testid="dev-replay-start">
                        <Play size={14} strokeWidth={1.5} aria-hidden />
                        {running ? t("replay.restart") : t("replay.start")}
                      </Button>
                    </div>
                  )}
                </Section>

                <Section title={t("sim.title")}>
                  {sim.isError ? (
                    <p className="text-[13px] text-text-md">{t("sim.unavailable")}</p>
                  ) : (
                    <dl className="grid grid-cols-4 gap-2 text-[13px]" data-testid="dev-sim">
                      {(["queued", "processing", "ready", "failed"] as const).map((k) => (
                        <div key={k} className="flex flex-col">
                          <dt className="text-text-lo">{t(`sim.${k}`)}</dt>
                          <dd className={cx("font-mono", k === "failed" && simCounts.failed ? "text-live" : "text-text-hi")} dir="ltr">{simCounts[k]}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </Section>

                {b && (
                  <p className="py-3 text-[12px] text-text-lo font-mono" dir="ltr">
                    {t("lastTick")} {b.lastTickAt ? new Date(b.lastTickAt).toISOString().slice(11, 19) : "—"} · {t("nextTick")} {b.nextTickAt ? new Date(b.nextTickAt).toISOString().slice(11, 19) : "—"} UTC
                  </p>
                )}
              </>
            )}
          </Tooltip.Provider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
