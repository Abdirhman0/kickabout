import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { SimMoment, SimSource } from "@pw/contracts";
import { Button, Chip, cx, ReplayCanvas, type ReplayLabels } from "@pw/ui";
import { useReplayLoader, type LoadState, type OpenReplay } from "./useReplayLoader.ts";

export const simKeys = {
  sources: ["sim", "sources"] as const,
  moments: (f: Record<string, string | undefined>) => ["sim", "moments", f] as const,
};

const KIND_TONE = {
  goal: "goal",
  shot: "default",
  chance: "info",
  highlight: "info",
  freeze_frame: "default",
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
        className="inline-flex items-center gap-2 h-7 text-[13px] text-warn"
        role="status"
        aria-live="polite"
      >
        <span
          aria-hidden
          className="inline-block size-1.5 rounded-full bg-warn animate-pulse motion-reduce:animate-none"
        />
        {t(`build.${s.status}`)}
      </span>
    );
  }
  if (s.status === "failed") {
    return (
      <span className="inline-flex items-center gap-2">
        <span className="text-[12px] text-live" role="alert">
          {t("build.failed")}
        </span>
        <Button size="sm" onClick={onLoad}>
          {t("build.retry")}
        </Button>
      </span>
    );
  }
  return (
    <Button size="sm" variant="secondary" onClick={onLoad} data-testid="load-replay">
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
    <li
      className="flex items-center gap-3 border-b border-line last:border-b-0 py-2 min-h-11"
      data-testid="moment-card"
    >
      <Chip tone={KIND_TONE[moment.kind]} className="shrink-0">
        {t(`kind.${moment.kind}`)}
      </Chip>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] text-text-hi truncate">
          <bdi>{moment.label}</bdi>
        </p>
        <p className="text-[12px] text-text-lo">
          {t("moment.half", { n: moment.period })}
          {moment.teamSide !== "none" && <> · {t(`side.${moment.teamSide}`)}</>}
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
        <Dialog.Overlay className="fixed inset-0 bg-bg-0/80 z-40" />
        <Dialog.Content
          className="fixed z-50 top-1/2 start-1/2 -translate-y-1/2 ltr:-translate-x-1/2 rtl:translate-x-1/2 w-[min(1000px,calc(100vw-32px))] max-h-[calc(100vh-32px)] overflow-auto bg-bg-1 border border-line rounded-lg p-4"
          aria-describedby={undefined}
          data-load-ms={open?.loadMs}
        >
          {open && (
            <>
              <div className="flex items-start gap-3 mb-3">
                <div className="min-w-0 flex-1">
                  <Dialog.Title className="font-display uppercase tracking-[0.04em] text-[20px] text-text-hi truncate">
                    <bdi>{open.moment.sourceTitle}</bdi>
                  </Dialog.Title>
                  <p className="text-[13px] text-text-md">
                    {t(`kind.${open.moment.kind}`)} · <bdi>{open.moment.label}</bdi>
                  </p>
                </div>
                <Dialog.Close asChild>
                  <Button size="sm" variant="ghost" aria-label={t("player.close")}>
                    <X size={16} strokeWidth={1.5} />
                  </Button>
                </Dialog.Close>
              </div>
              <ReplayCanvas clip={open.clip} labels={labels} />
              {!open.clip.freeze && <p className="mt-2 text-[12px] text-text-lo">{t("player.shortcuts")}</p>}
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
      <div className="flex flex-col gap-4">
        {visible.map((s) => (
          <section
            key={s.id}
            className="bg-bg-1 border border-line rounded-md"
            aria-labelledby={`src-${s.id}`}
          >
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 border-b border-line">
              <h2
                id={`src-${s.id}`}
                className="font-display uppercase tracking-[0.04em] text-[16px] text-text-hi"
              >
                <bdi>{s.title}</bdi>
              </h2>
              <span className="text-[12px] text-text-md">{t(`provider.${s.provider}`)}</span>
              <span className="text-[12px] text-text-lo">
                {s.matchDate ? fmt.format(new Date(`${s.matchDate}T12:00:00Z`)) : t("moment.undated")}
              </span>
              <span className="ms-auto text-[12px] text-text-lo">
                {t("moment.momentCount", { count: bySource.get(s.id)?.length ?? 0 })}
              </span>
            </header>
            <ul className={cx("px-4")}>
              {(bySource.get(s.id) ?? []).map((m) => (
                <MomentCard
                  key={m.id}
                  moment={m}
                  state={loader.states[m.id]}
                  onLoad={() => void loader.load(m)}
                />
              ))}
            </ul>
            <p className="px-4 py-2 border-t border-line text-[12px] text-text-lo">
              {t("moment.licence")}: {s.licenseNote}
            </p>
          </section>
        ))}
      </div>
      <ReplayDialog open={loader.open} onClose={loader.close} />
    </>
  );
}
