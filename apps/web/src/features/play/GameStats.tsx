// Goals & assists after a game: organizers record and confirm, players submit their own line (pending until
// confirmed). Man of the match = top final match rating.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Medal, NotePencil, X } from "@phosphor-icons/react";
import type { GameStatRowDTO, GameStatsDTO } from "@pw/contracts";
import { Avatar, Badge, Button, Card, cx, IconButton, Skeleton } from "@pw/ui";
import { del, get, post, put } from "../../lib/api.ts";
import { gk, useAction } from "./games-api.ts";

const statsKey = (id: string) => [...gk.game(id), "stats"] as const;

function NumberBox({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={50}
      value={value}
      aria-label={label}
      dir="ltr"
      onChange={(e) => onChange(Math.max(0, Math.min(50, Math.trunc(Number(e.target.value) || 0))))}
      className="h-11 w-16 rounded-md border border-line-strong/60 bg-surface px-2 text-center text-base tabular-nums text-ink"
    />
  );
}

export function GameStats({ gameId, meId }: { gameId: string; meId: string | null }) {
  const { t } = useTranslation("play");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: statsKey(gameId), queryFn: () => get<GameStatsDTO>(`/games/${gameId}/stats`) });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, { goals: number; assists: number }>>({});
  const [mine, setMine] = useState<{ goals: number; assists: number } | null>(null);
  const set = (r: GameStatsDTO) => qc.setQueryData(statsKey(gameId), r);
  const save = useAction(
    () => put<GameStatsDTO>(`/games/${gameId}/stats`, { players: Object.entries(draft).map(([userId, v]) => ({ userId, ...v })) }),
    { gameId, ok: t("stats.saved"), onSuccess: (r) => (set(r), setEditing(false)) },
  );
  const submit = useAction(() => put<GameStatsDTO>(`/games/${gameId}/stats/me`, mine!), { gameId, ok: t("stats.submitted"), onSuccess: (r) => (set(r), setMine(null)) });
  const confirm = useAction((userId: string) => post<GameStatsDTO>(`/games/${gameId}/stats/${userId}/confirm`), { gameId, onSuccess: set });
  const drop = useAction((userId: string) => del<GameStatsDTO>(`/games/${gameId}/stats/${userId}`), { gameId, onSuccess: set });

  if (q.isLoading) return <Skeleton className="h-40 w-full" rounded="lg" />;
  const s = q.data;
  if (!s || !s.open || !s.rows.length) return null;
  const me = s.rows.find((r) => r.userId === meId);
  const startEdit = () => {
    setDraft(Object.fromEntries(s.rows.map((r) => [r.userId, { goals: r.goals, assists: r.assists }])));
    setEditing(true);
  };
  const statusBadge = (r: GameStatRowDTO) => (r.status === "pending" ? <Badge tone="warning">{t("stats.pending")}</Badge> : null);

  return (
    <Card className="p-5" data-testid="game-stats">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold text-ink">{t("stats.title")}</h2>
        {s.canEdit && !editing && (
          <Button variant="secondary" size="sm" iconStart={<NotePencil size={18} />} onClick={startEdit} data-testid="stats-edit">
            {t("stats.record")}
          </Button>
        )}
      </div>
      {s.pending > 0 && s.canEdit && <p className="mb-2 text-sm text-ink-muted">{t("stats.pendingCount", { count: s.pending })}</p>}
      <table className="w-full text-sm">
        <caption className="sr-only">{t("stats.title")}</caption>
        <thead className="text-xs text-ink-muted">
          <tr className="border-b border-line">
            <th scope="col" className="py-2 text-start">{t("stats.player")}</th>
            <th scope="col" className="w-16 py-2 text-center" title={t("stats.goalsLong")}>{t("stats.goals")}</th>
            <th scope="col" className="w-16 py-2 text-center" title={t("stats.assistsLong")}>{t("stats.assists")}</th>
            {s.canEdit && !editing && <th scope="col" className="w-24 py-2"><span className="sr-only">{t("stats.actions")}</span></th>}
          </tr>
        </thead>
        <tbody>
          {s.rows.map((r) => (
            <tr key={r.userId} className="border-b border-line last:border-0" data-testid="stats-row">
              <th scope="row" className="py-2 text-start font-medium">
                <span className="flex min-w-0 items-center gap-2">
                  <Avatar name={r.displayName} size={28} />
                  <Link to="/play/players/$id" params={{ id: r.userId }} className="truncate text-ink hover:underline">
                    {r.displayName}
                  </Link>
                  {s.motm.includes(r.userId) && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-brand" title={t("stats.motmLong")}>
                      <Medal size={16} aria-hidden weight="fill" />
                      {t("stats.motm")}
                    </span>
                  )}
                  {statusBadge(r)}
                </span>
              </th>
              {editing ? (
                <>
                  <td className="py-1 text-center">
                    <NumberBox label={t("stats.goalsFor", { name: r.displayName })} value={draft[r.userId]?.goals ?? 0} onChange={(n) => setDraft((d) => ({ ...d, [r.userId]: { ...d[r.userId]!, goals: n } }))} />
                  </td>
                  <td className="py-1 text-center">
                    <NumberBox label={t("stats.assistsFor", { name: r.displayName })} value={draft[r.userId]?.assists ?? 0} onChange={(n) => setDraft((d) => ({ ...d, [r.userId]: { ...d[r.userId]!, assists: n } }))} />
                  </td>
                </>
              ) : (
                <>
                  <td className={cx("py-2 text-center font-display text-base tabular-nums", r.status === "pending" && "text-ink-muted")}>{r.goals}</td>
                  <td className={cx("py-2 text-center font-display text-base tabular-nums", r.status === "pending" && "text-ink-muted")}>{r.assists}</td>
                </>
              )}
              {s.canEdit && !editing && (
                <td className="py-1 text-end">
                  {r.status === "pending" && (
                    <span className="inline-flex">
                      <IconButton label={t("stats.confirm", { name: r.displayName })} icon={<Check size={18} />} onClick={() => confirm.mutate(r.userId)} data-testid="stats-confirm" />
                      <IconButton label={t("stats.drop", { name: r.displayName })} icon={<X size={18} />} onClick={() => drop.mutate(r.userId)} />
                    </span>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setEditing(false)}>
            {t("stats.cancel")}
          </Button>
          <Button variant="brand" loading={save.isPending} onClick={() => save.mutate(undefined)} data-testid="stats-save">
            {t("stats.save")}
          </Button>
        </div>
      )}
      {s.canSubmit && !s.canEdit && me && (
        <div className="mt-4 border-t border-line pt-3">
          {mine ? (
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm text-ink-muted">
                {t("stats.goalsLong")}
                <NumberBox label={t("stats.goalsLong")} value={mine.goals} onChange={(n) => setMine({ ...mine, goals: n })} />
              </label>
              <label className="flex flex-col gap-1 text-sm text-ink-muted">
                {t("stats.assistsLong")}
                <NumberBox label={t("stats.assistsLong")} value={mine.assists} onChange={(n) => setMine({ ...mine, assists: n })} />
              </label>
              <Button variant="brand" loading={submit.isPending} onClick={() => submit.mutate(undefined)} data-testid="stats-submit">
                {t("stats.send")}
              </Button>
              <Button variant="ghost" onClick={() => setMine(null)}>
                {t("stats.cancel")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-ink-muted">{me.status === "confirmed" ? t("stats.confirmedMine") : me.status === "pending" ? t("stats.waiting") : t("stats.submitHint")}</p>
              <Button variant="secondary" size="sm" onClick={() => setMine({ goals: me.goals, assists: me.assists })} data-testid="stats-mine">
                {t("stats.submitMine")}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
