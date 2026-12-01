// Admin "Clips" queue: pending clips (waiting for approval) and reported ones, with approve / hide / delete.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, EyeSlash, FilmSlate, Trash } from "@phosphor-icons/react";
import type { AdminClipDTO, ClipDTO } from "@pw/contracts";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, SegmentedControl, Skeleton } from "@pw/ui";
import { del, get, patch, qs } from "../../lib/api.ts";
import { ClipEmbed } from "../social/clips.tsx";
import { useAdminAction } from "./api.ts";

type Filter = "pending" | "reported" | "hidden";

export function ClipsQueueSection() {
  const { t } = useTranslation(["admin", "common"]);
  const [filter, setFilter] = useState<Filter>("pending");
  const q = useQuery({ queryKey: ["admin", "clips", filter], queryFn: () => get<AdminClipDTO[]>(`/admin/clips${qs({ filter })}`) });
  return (
    <section aria-labelledby="admin-clips" className="flex flex-col gap-3" data-testid="admin-clips">
      <div>
        <h2 id="admin-clips" className="text-xl font-semibold text-ink">{t("clips.title")}</h2>
        <p className="mt-0.5 text-sm text-ink-muted">{t("clips.text")}</p>
      </div>
      <SegmentedControl<Filter>
        label={t("clips.filter")}
        value={filter}
        onChange={setFilter}
        options={(["pending", "reported", "hidden"] as const).map((f) => ({ value: f, label: t(`clips.filters.${f}`), "data-testid": `admin-clips-${f}` }))}
      />
      {q.isLoading ? (
        <Skeleton className="h-32 w-full" rounded="lg" />
      ) : q.isError ? (
        <ErrorState text={t("errors.generic")} retryLabel={t("common:state.retry")} onRetry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <Card tone="sunk" className="p-5"><EmptyState className="py-0" icon={<FilmSlate size={24} />} text={t(`clips.empty.${filter}`)} /></Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {q.data.map((c) => <ClipRow key={c.id} c={c} />)}
        </ul>
      )}
    </section>
  );
}

function ClipRow({ c }: { c: AdminClipDTO }) {
  const { t, i18n } = useTranslation(["admin", "common"]);
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const refreshClips = () => void qc.invalidateQueries({ queryKey: ["clips"] });
  const setStatus = useAdminAction((status: ClipDTO["status"]) => patch<ClipDTO>(`/clips/${c.id}`, { status }), (_r, s) => {
    refreshClips();
    return t(s === "public" ? "clips.approved" : "content.hidden");
  });
  const remove = useAdminAction(() => del(`/clips/${c.id}`), () => {
    refreshClips();
    return t("content.deleted");
  });
  const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(new Date(c.createdAt));
  return (
    <li>
      <Card className="flex h-full flex-col overflow-hidden p-0" data-testid="admin-clip">
        <ClipEmbed clip={c} />
        <div className="flex flex-1 flex-col gap-2 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={c.status === "pending" ? "warning" : c.status === "hidden" ? "danger" : "success"}>{t(`clips.status.${c.status}`)}</Badge>
            {c.reports > 0 && <Badge tone="danger">{t("clips.reports", { count: c.reports })}</Badge>}
            {c.isClassic && <Badge tone="info">{t("clips.classic")}</Badge>}
          </div>
          <p className="text-base font-semibold text-ink" dir="auto">{c.title}</p>
          <p className="text-sm text-ink-muted">
            {c.createdBy ? t("clips.by", { name: c.createdBy.displayName }) : t("reports.byUnknown")} · {when} · {t("clips.likes", { count: c.likes })}
          </p>
          {c.lastReportReason && <p className="rounded-md bg-surface-2 px-3 py-2 text-sm text-ink">“{c.lastReportReason}”</p>}
          <div className="mt-auto flex flex-wrap gap-2 pt-1">
            {c.status !== "public" && (
              <Button size="sm" variant="secondary" iconStart={<Check size={16} />} loading={setStatus.isPending && setStatus.variables === "public"} onClick={() => setStatus.mutate("public")} data-testid="admin-clip-approve">
                {c.status === "hidden" ? t("content.unhide") : t("clips.approve")}
              </Button>
            )}
            {c.status !== "hidden" && (
              <Button size="sm" variant="secondary" iconStart={<EyeSlash size={16} />} loading={setStatus.isPending && setStatus.variables === "hidden"} onClick={() => setStatus.mutate("hidden")} data-testid="admin-clip-hide">
                {t("content.hide")}
              </Button>
            )}
            <Button size="sm" variant="danger" iconStart={<Trash size={16} />} onClick={() => setConfirm(true)} data-testid="admin-clip-delete">
              {t("content.delete")}
            </Button>
          </div>
        </div>
      </Card>
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        size="sm"
        title={t("content.confirmTitle", { type: t("reports.type.clip").toLowerCase() })}
        description={t("content.confirmText")}
        closeLabel={t("common:actions.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>{t("common:actions.cancel")}</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: () => setConfirm(false) })}>{t("content.delete")}</Button>
          </>
        }
      />
    </li>
  );
}
