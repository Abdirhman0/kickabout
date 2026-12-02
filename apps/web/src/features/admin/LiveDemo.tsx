// Admin → Live demo: replay a past match day as if it were live (Matches shows it with a REPLAY badge).
// Works with DEV_TOOLS off; replays use the bundled historical days, so no provider calls.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Broadcast, Stop } from "@phosphor-icons/react";
import type { BudgetStatus, ReplaySources } from "@pw/contracts";
import { Badge, Button, Card, Select, Skeleton } from "@pw/ui";
import { del, get, post } from "../../lib/api.ts";

const SPEEDS = [1, 6, 10, 60] as const;
const keys = { status: ["dev", "budget"] as const, sources: ["dev", "replay-sources"] as const };

export function LiveDemoSection() {
  const { t } = useTranslation("admin");
  const qc = useQueryClient();
  const status = useQuery({ queryKey: keys.status, queryFn: () => get<BudgetStatus>("/dev/budget"), refetchInterval: 15_000 });
  const sources = useQuery({ queryKey: keys.sources, queryFn: () => get<ReplaySources>("/dev/replay/sources"), staleTime: 60_000 });
  const dates = sources.data?.historicalDates ?? [];
  const [date, setDate] = useState("");
  const [speed, setSpeed] = useState<number>(6);
  const [msg, setMsg] = useState<string | null>(null);
  const done = (m: string) => {
    setMsg(m);
    void qc.invalidateQueries({ queryKey: keys.status });
  };
  const fail = (e: unknown) => setMsg(e instanceof Error ? e.message : t("liveDemo.failed"));
  const start = useMutation({
    mutationFn: () => post<{ fixtures?: number }>("/dev/replay", { kind: "historical", date: date || dates[dates.length - 1], speed }),
    onSuccess: (r) => done(t("liveDemo.started", { count: r.fixtures ?? 0 })),
    onError: fail,
  });
  const stop = useMutation({ mutationFn: (id: string) => del(`/dev/replay/${id}`), onSuccess: () => done(t("liveDemo.stopped")), onError: fail });
  const running = status.data?.replay?.status === "running" ? status.data.replay : null;

  return (
    <section aria-labelledby="admin-live-demo" className="flex flex-col gap-3">
      <div>
        <h2 id="admin-live-demo" className="text-xl font-semibold text-ink">{t("liveDemo.title")}</h2>
        <p className="mt-0.5 text-sm text-ink-muted">{t("liveDemo.text")}</p>
      </div>
      <Card className="flex flex-col gap-4 p-4" data-testid="admin-live-demo">
        {status.isLoading || sources.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : running ? (
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="danger">{t("liveDemo.running")}</Badge>
            <span dir="ltr" className="text-sm text-ink-muted">{running.sourceDate} · {running.speed}×</span>
            <Button variant="danger" className="ms-auto" iconStart={<Stop size={18} />} loading={stop.isPending} onClick={() => stop.mutate(running.id)} data-testid="admin-live-demo-stop">
              {t("liveDemo.stop")}
            </Button>
          </div>
        ) : dates.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("liveDemo.none")}</p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t("liveDemo.day")}
              <Select value={date || dates[dates.length - 1]} onChange={(e) => setDate(e.target.value)} dir="ltr">
                {dates.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t("liveDemo.speed")}
              <Select value={String(speed)} onChange={(e) => setSpeed(Number(e.target.value))} dir="ltr">
                {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
              </Select>
            </label>
            <Button variant="primary" iconStart={<Broadcast size={18} />} loading={start.isPending} onClick={() => start.mutate()} data-testid="admin-live-demo-start">
              {t("liveDemo.start")}
            </Button>
          </div>
        )}
        {msg && <p role="status" className="text-sm text-ink-muted">{msg}</p>}
      </Card>
    </section>
  );
}
