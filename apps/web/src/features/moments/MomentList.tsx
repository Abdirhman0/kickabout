import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import * as Dialog from "@radix-ui/react-dialog";
import { Play, X } from "@phosphor-icons/react";
import type { SimMoment, SimSource } from "@pw/contracts";
import { Badge, Button, IconButton, ReplayBadge, ReplayCanvas, type ReplayLabels } from "@pw/ui";
import { useReplayLoader, type LoadState, type OpenReplay } from "./useReplayLoader.ts";

export const simKeys = {
  sources: ["sim", "sources"] as const,
  moments: (f: Record<string, string | undefined>) => ["sim", "moments", f] as const,
};

const KIND_TONE = {
  goal: "action",
  shot: "neutral",
  chance: "info",
  highlight: "brand",
  freeze_frame: "neutral",
} as const;

export function useReplayLabels(): ReplayLabels {
  const { t } = useTranslation("sim");
  return useMemo(
    () => ({
      play: t("player.play"),
      pause: t("player.pause"),
      stepBack: t("player.stepBack"),
      stepForward: t("player.stepForward"),
      speed: t("player.speed"),
      names: t("player.names"),
      timeline: t("player.timeline"),
      freezeFrame: t("player.freezeFrame"),
      canvas: t("player.canvas"),
      markers: {
        goal: t("kind.goal"),
        shot: t("kind.shot"),
        chance: t("kind.chance"),
        highlight: t("kind.highlight"),
        freeze_frame: t("kind.freeze_frame"),
      },
    }),
    [t],
  );
}

function LoadButton({
  moment,
  state,
  onLoad,
}: {
  moment: SimMoment;
  state: LoadState | undefined;
  onLoad: () => void;
}) {
  const { t } = useTranslation("sim");
  const s = state ?? { status: "idle" as const };
  if (s.status === "queued" || s.status === "processing" || s.status === "fetching") {
    return (
      <span
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-warning"
        role="status"
        aria-live="polite"
      >
        <span
          aria-hidden
          className="inline-block size-2 rounded-full bg-warning-fill animate-pulse motion-reduce:animate-none"
        />
        {t(`build.${s.status}`)}
      </span>
    );
  }
  if (s.status === "failed") {
    return (
      <span className="inline-flex items-center gap-2">
        <span className="text-sm text-danger" role="alert">
          {t("build.failed")}
        </span>
        <Button size="sm" onClick={onLoad}>
          {t("build.retry")}
        </Button>
      </span>
    );
  }
  return (
    <Button size="sm" variant="brand" onClick={onLoad} data-testid="load-replay" iconStart={<Play size={16} weight="fill" />}>
      {t(moment.clip?.status === "ready" ? "build.open" : "build.load")}
    </Button>
  );
}

export function MomentCard({
  moment,
  state,
  onLoad,
}: {
  moment: SimMoment;
  state: LoadState | undefined;
  onLoad: () => void;
}) {
  const { t } = useTranslation("sim");
  return (
    <li className="flex min-h-36 flex-col justify-between gap-4 rounded-lg border border-line bg-surface p-4 shadow-sm" data-testid="moment-card">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Badge tone={KIND_TONE[moment.kind]}>{t(`kind.${moment.kind}`)}</Badge>
          <span className="text-sm text-ink-muted">
            {t("moment.half", { n: moment.period })}
            {moment.teamSide !== "none" && <> / {t(`side.${moment.teamSide}`)}</>}
          </span>
        </div>
        <p className="line-clamp-2 text-base font-medium text-ink">
          <bdi>{moment.label}</bdi>
        </p>
      </div>
      <LoadButton moment={moment} state={state} onLoad={onLoad} />
    </li>
  );
}

export function ReplayDialog({ open, onClose }: { open: OpenReplay | null; onClose: () => void }) {
  const { t } = useTranslation("sim");
  const labels = useReplayLabels();
  return (
    <Dialog.Root open={!!open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-scrim/55" />
        <Dialog.Content
          className="fixed z-50 top-1/2 start-1/2 -translate-y-1/2 ltr:-translate-x-1/2 rtl:translate-x-1/2 w-[min(1040px,calc(100vw-16px))] max-h-[calc(100dvh-16px)] overflow-auto rounded-xl border border-line bg-surface p-4 text-ink shadow-lg desk:p-6 animate-[ka-pop_var(--dur-base)_var(--motion-out)] motion-reduce:animate-none"
          aria-describedby={undefined}
          data-load-ms={open?.loadMs}
        >
          {open && (
            <>
              <div className="flex items-start gap-3 mb-3">
                <div className="min-w-0 flex-1">
                  <Dialog.Title className="flex items-center gap-2 truncate text-xl font-semibold text-ink">
                    <ReplayBadge label={t("replayBadge")} />
                    <bdi>{open.moment.sourceTitle}</bdi>
                  </Dialog.Title>
                  <p className="mt-1 text-base text-ink-muted">
                    {t(`kind.${open.moment.kind}`)}: <bdi>{open.moment.label}</bdi>
                  </p>
                </div>
                <Dialog.Close asChild>
                  <IconButton label={t("player.close")} icon={<X size={20} />} className="-me-2 -mt-1" />
                </Dialog.Close>
              </div>
              <ReplayCanvas clip={open.clip} labels={labels} />
              {!open.clip.freeze && <p className="mt-3 hidden text-sm text-ink-muted desk:block">{t("player.shortcuts")}</p>}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Moments grouped by source, with the shared loader + player dialog. */
export function MomentGroups({ sources, moments }: { sources: SimSource[]; moments: SimMoment[] }) {
  const { t, i18n } = useTranslation("sim");
  const loader = useReplayLoader();
  const bySource = useMemo(() => {
    const m = new Map<string, SimMoment[]>();
    for (const mo of moments) m.set(mo.sourceId, [...(m.get(mo.sourceId) ?? []), mo]);
    return m;
  }, [moments]);
  const fmt = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language === "ar" ? "ar-KW-u-nu-latn" : i18n.language, {
        dateStyle: "medium",
      }),
    [i18n.language],
  );
  const visible = sources.filter((s) => bySource.has(s.id));
  return (
    <>
      <div className="flex flex-col gap-10">
        {visible.map((s) => (
          <section key={s.id} aria-labelledby={`src-${s.id}`}>
            <header className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b-2 border-ink pb-2">
              <h2 id={`src-${s.id}`} className="text-xl font-semibold text-ink">
                <bdi>{s.title}</bdi>
              </h2>
              <span className="text-sm text-ink-muted">{t(`provider.${s.provider}`)}</span>
              <span className="text-sm text-ink-muted">{s.matchDate ? fmt.format(new Date(`${s.matchDate}T12:00:00Z`)) : t("moment.undated")}</span>
              <span className="ms-auto text-sm text-ink-muted">{t("moment.momentCount", { count: bySource.get(s.id)?.length ?? 0 })}</span>
            </header>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(bySource.get(s.id) ?? []).map((m) => (
                <MomentCard key={m.id} moment={m} state={loader.states[m.id]} onLoad={() => void loader.load(m)} />
              ))}
            </ul>
            <p className="mt-3 text-sm text-ink-muted">
              {t("moment.licence")}: {s.licenseNote}
            </p>
          </section>
        ))}
      </div>
      <ReplayDialog open={loader.open} onClose={loader.close} />
    </>
  );
}
