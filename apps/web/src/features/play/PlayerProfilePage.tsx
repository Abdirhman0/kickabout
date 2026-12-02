import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CalendarBlank, CaretRight, MapPin, Star } from "@phosphor-icons/react";
import { computeOvr, type PlayerCardDTO, type PlayerCardStats } from "@pw/contracts";
import { Badge, Button, buttonClass, Card, Chip, cx, Dialog, ErrorState, Skeleton } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { intlLocale } from "../../lib/i18n.ts";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useErrorText, usePlayerCard, useRatePlayer } from "./games-api.ts";
import { PlayerCard } from "./PlayerCard.tsx";
import { FollowButton } from "../discover/FollowButton.tsx";
import { FollowCounts, PersonMenu } from "../social/components.tsx";

const STAT_KEYS: (keyof PlayerCardStats)[] = ["pac", "sho", "pas", "dri", "def", "phy"];

type PresetKey = "balanced" | "speedster" | "finisher" | "playmaker" | "wall";

const PRESETS: Record<PresetKey, PlayerCardStats> = {
  balanced: { pac: 75, sho: 75, pas: 75, dri: 75, def: 75, phy: 75 },
  speedster: { pac: 90, sho: 74, pas: 72, dri: 84, def: 58, phy: 72 },
  finisher: { pac: 78, sho: 90, pas: 70, dri: 79, def: 48, phy: 76 },
  playmaker: { pac: 74, sho: 72, pas: 90, dri: 86, def: 64, phy: 68 },
  wall: { pac: 70, sho: 52, pas: 72, dri: 64, def: 90, phy: 88 },
};

const PRESET_KEYS: PresetKey[] = ["balanced", "speedster", "finisher", "playmaker", "wall"];

function statBarTone(value: number): string {
  if (value >= 82) return "bg-success";
  if (value >= 68) return "bg-brand";
  return "bg-warning-fill";
}

export function PlayerProfilePage() {
  const { id } = useParams({ from: "/play/players/$id" });
  const { t } = useTranslation(["play", "common"]);
  const errorText = useErrorText();
  const q = usePlayerCard(id);
  const data = q.data;
  useDocumentTitle(data ? `${data.displayName} – ${t("v2.card.title")}` : t("v2.card.title"));

  if (q.isLoading) return <PlayerProfileSkeleton />;
  if (!data) {
    return (
      <div className="mx-auto w-full max-w-[1040px] px-4 pb-24 pt-5 desk:px-6 desk:pt-8">
        <Link
          to="/play"
          className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft aria-hidden size={16} className="rtl:-scale-x-100" />
          {t("v2.card.backToPlay")}
        </Link>
        <ErrorState
          text={q.error ? errorText(q.error) : t("errors.NOT_FOUND")}
          retryLabel={t("v2.retry")}
          onRetry={() => void q.refetch()}
        />
      </div>
    );
  }
  return <PlayerProfileContent data={data} />;
}

function PlayerProfileSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1040px] px-4 pb-24 pt-5 desk:px-6 desk:pt-8" aria-busy="true">
      <Skeleton className="mb-4 h-5 w-28" />
      <div className="grid gap-8 lg:grid-cols-[300px_1fr]">
        <div className="flex flex-col items-center gap-4">
          <Skeleton className="aspect-[3/4.2] w-full max-w-[270px]" rounded="lg" />
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-11 w-full max-w-[270px]" rounded="md" />
        </div>
        <div className="flex flex-col gap-6">
          <Skeleton className="h-40 w-full" rounded="lg" />
          <Skeleton className="h-64 w-full" rounded="lg" />
          <Skeleton className="h-48 w-full" rounded="lg" />
        </div>
      </div>
    </div>
  );
}

function PlayerProfileContent({ data }: { data: PlayerCardDTO }) {
  const { t } = useTranslation(["play", "common"]);
  const { data: me } = useMe();
  const [rateOpen, setRateOpen] = useState(false);

  const isSelf = me?.id === data.userId;
  // older API versions don't send matchRating yet
  const mr = data.matchRating ?? { average: null, selfAverage: null, teamAverage: null, games: 0 };
  const dateFmt = new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium" });

  return (
    <div
      className="mx-auto w-full max-w-[1040px] px-4 pb-24 pt-5 desk:px-6 desk:pt-8"
      data-testid="player-profile-page"
      data-user-id={data.userId}
    >
      <Link
        to="/play"
        className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft aria-hidden size={16} className="rtl:-scale-x-100" />
        {t("v2.card.backToPlay")}
      </Link>

      <div className="grid gap-8 lg:grid-cols-[300px_1fr]">
        {/* Left column: FIFA shield card + rating caption + rate action */}
        <aside className="flex flex-col items-center gap-4">
          <PlayerCard card={data} />

          <p className="max-w-[270px] text-center text-sm text-ink-muted" data-testid="ratings-caption">
            {data.ratingsCount > 0
              ? t("v2.card.basedOnRatings", { count: data.ratingsCount })
              : t("v2.card.noRatingsYet")}
          </p>

          <div className="flex w-full max-w-[270px] flex-col items-center gap-2" data-testid="profile-social">
            <FollowCounts userId={data.userId} displayName={data.displayName} social={data.social} className="flex justify-center" />
            {!isSelf && (
              <div className="flex w-full items-center gap-2">
                <FollowButton userId={data.userId} displayName={data.displayName} size="md" block className="flex-1" />
                {me && data.social && <PersonMenu userId={data.userId} displayName={data.displayName} social={data.social} />}
              </div>
            )}
            {me && !isSelf && data.social?.followBlockedReason === "privacy" && !data.social.isFollowing && (
              <p className="text-center text-xs text-ink-muted">{t("social:follow.privacyNote")}</p>
            )}
          </div>

          <div className="flex w-full max-w-[270px] flex-col items-center gap-2">
            {!me ? (
              <Link
                to="/auth/login"
                search={{ next: `/play/players/${data.userId}` }}
                className={buttonClass({ variant: "primary", size: "lg", block: true })}
                data-testid="signin-to-rate"
              >
                {t("v2.card.signInToRate")}
              </Link>
            ) : isSelf ? (
              <Badge tone="neutral">{t("v2.card.cannotRateSelf")}</Badge>
            ) : data.canRate ? (
              <Button
                variant="primary"
                size="lg"
                block
                iconStart={<Star size={18} weight="fill" />}
                onClick={() => setRateOpen(true)}
                data-testid="rate-player-btn"
              >
                {t("v2.card.ratePlayer")}
              </Button>
            ) : data.alreadyRated ? (
              <>
                <Button variant="secondary" size="lg" block disabled data-testid="already-rated-btn">
                  {t("v2.card.ratePlayer")}
                </Button>
                <Badge tone="success">{t("v2.card.alreadyRated")}</Badge>
              </>
            ) : null}
          </div>
        </aside>

        {/* Right column: Career stats, Attribute breakdown, Recent games */}
        <div className="flex min-w-0 flex-col gap-6">
          {/* Career Stats Card */}
          <Card className="p-5" data-testid="career-stats-card">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-xl font-semibold text-ink">{t("v2.card.career.title")}</h1>
              {data.primaryGroup && (
                <Link
                  to="/play/groups/$id"
                  params={{ id: data.primaryGroup.id }}
                  className="text-sm font-medium text-brand underline-offset-4 hover:underline"
                >
                  {data.primaryGroup.name}
                </Link>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label={t("v2.card.career.gamesPlayed")} value={data.gamesPlayed} />
              <StatTile label={t("v2.card.career.matchRating")} value={mr.average != null ? mr.average.toFixed(1) : "–"} />
              <StatTile label={t("v2.card.career.ratingsReceived")} value={data.ratingsCount} />
              <StatTile label={t("v2.card.career.groups")} value={data.groupsCount} />
              {data.career && (
                <>
                  <StatTile label={t("stats.goalsLong")} value={data.career.goals} />
                  <StatTile label={t("stats.assistsLong")} value={data.career.assists} />
                  <StatTile label={t("stats.motmLong")} value={data.career.motm} />
                </>
              )}
            </div>
          </Card>

          {/* Match rating: self vs teammates (20% / 80%) */}
          <Card className="p-5" data-testid="match-rating-card">
            <h2 className="text-xl font-semibold text-ink">{t("v2.card.mr.title")}</h2>
            <p className="mt-1 text-sm text-ink-muted">{t("v2.card.mr.lead")}</p>
            {mr.games === 0 ? (
              <p className="mt-4 text-sm text-ink-muted">{isSelf ? t("v2.card.mr.emptySelf") : t("v2.card.mr.empty")}</p>
            ) : (
              <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                {[
                  { label: isSelf ? t("v2.card.mr.yours") : t("v2.card.mr.self"), value: mr.selfAverage, testId: "mr-self" },
                  { label: t("v2.card.mr.team"), value: mr.teamAverage, testId: "mr-team" },
                  { label: t("v2.card.mr.final"), value: mr.average, testId: "mr-final" },
                ].map((x) => (
                  <div key={x.testId} className="rounded-lg bg-surface-2 p-3" data-testid={x.testId}>
                    <div className="font-display text-3xl font-bold tabular-nums text-ink">{x.value != null ? x.value.toFixed(1) : "–"}</div>
                    <div className="text-xs text-ink-muted">{x.label}</div>
                  </div>
                ))}
              </div>
            )}
            {mr.games > 0 && <p className="mt-2 text-xs text-ink-muted">{t("v2.card.mr.games", { count: mr.games })}</p>}
          </Card>

          {/* Attribute Breakdown Card */}
          <Card className="p-5" data-testid="attribute-breakdown-card">
            <h2 className="mb-4 text-xl font-semibold text-ink">{t("v2.card.attributesTitle")}</h2>
            <div className="grid gap-3.5 sm:grid-cols-2">
              {STAT_KEYS.map((k) => {
                const val = data.stats[k];
                const pct = Math.max(0, Math.min(100, (val / 99) * 100));
                return (
                  <div key={k} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-ink">
                        {t(`v2.card.statNames.${k}`)}{" "}
                        <span className="text-xs uppercase text-ink-muted">({t(`v2.card.stats.${k}`)})</span>
                      </span>
                      <span dir="ltr" className="font-score text-xl font-bold leading-none tabular-nums text-ink">
                        {val}
                        <span className="text-xs font-normal text-ink-muted"> / 99</span>
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={99}
                      aria-valuenow={val}
                      aria-label={t(`v2.card.statNames.${k}`)}
                      className="h-2.5 w-full overflow-hidden rounded-full bg-surface-3"
                    >
                      <div
                        className={cx("h-full rounded-full transition-[width] duration-300", statBarTone(val))}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Recent Games Card */}
          {data.recentGames.length > 0 && (
            <Card className="p-5" data-testid="recent-games-card">
              <h2 className="mb-3 text-xl font-semibold text-ink">{t("v2.card.recentGames")}</h2>
              <ul className="divide-y divide-line">
                {data.recentGames.map((g) => (
                  <li key={g.id}>
                    <Link
                      to="/play/games/$id"
                      params={{ id: g.id }}
                      className="flex min-h-14 items-center justify-between gap-3 py-2.5 outline-none transition-colors hover:text-brand focus-visible:outline-2 focus-visible:outline-focus"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-medium text-ink">{g.title}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-ink-muted">
                          <span className="inline-flex items-center gap-1">
                            <CalendarBlank aria-hidden size={14} />
                            {dateFmt.format(new Date(g.startsAt))}
                          </span>
                          {g.placeName && (
                            <span className="inline-flex items-center gap-1 truncate">
                              <MapPin aria-hidden size={14} />
                              {g.placeName}
                            </span>
                          )}
                        </p>
                      </div>
                      <CaretRight aria-hidden size={18} className="shrink-0 text-ink-muted rtl:-scale-x-100" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <RatePlayerDialog key={data.userId} data={data} open={rateOpen} onOpenChange={setRateOpen} />
    </div>
  );
}

function StatTile({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface-2 px-3.5 py-3">
      <span className="text-xs font-medium text-ink-muted">{label}</span>
      <span dir="ltr" className="font-score text-3xl font-extrabold leading-none tabular-nums text-ink">
        {value}
      </span>
      {hint && <span className="text-xs leading-tight text-ink-muted">{hint}</span>}
    </div>
  );
}

function RatePlayerDialog({
  data,
  open,
  onOpenChange,
}: {
  data: PlayerCardDTO;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation(["play", "common"]);
  const rate = useRatePlayer(data.userId);
  const { reset: resetRate } = rate;
  const [draft, setDraft] = useState<PlayerCardStats>({ ...data.stats });
  const [activePreset, setActivePreset] = useState<PresetKey | null>(null);
  const prevOpen = useRef(false);

  useEffect(() => {
    if (open && !prevOpen.current) {
      setDraft({ ...data.stats });
      setActivePreset(null);
    } else if (!open && prevOpen.current) {
      resetRate();
    }
    prevOpen.current = open;
  }, [open, data.stats, resetRate]);

  const previewOvr = computeOvr(draft, data.position);

  const applyPreset = (key: PresetKey) => {
    setDraft({ ...PRESETS[key] });
    setActivePreset(key);
  };

  const setStat = (key: keyof PlayerCardStats, value: number) => {
    setActivePreset(null);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const submit = () => {
    rate.mutate(
      {
        gameId: data.eligibleGameId ?? undefined,
        ...draft,
      },
      {
        onSuccess: () => onOpenChange(false),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("v2.card.rateTitle", { name: data.displayName })}
      description={t("v2.card.rateLead")}
      closeLabel={t("common:actions.close")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            variant="primary"
            loading={rate.isPending}
            onClick={submit}
            data-testid="submit-rating-btn"
          >
            {t("v2.card.submitRating")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        {/* Live OVR Preview */}
        <div className="flex items-center justify-between rounded-lg border border-line bg-surface-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Badge tone="brand">{t(`v2.card.positions.${data.position}`)}</Badge>
            <span className="text-sm font-medium text-ink-muted">{t("v2.card.ovr")}</span>
          </div>
          <span
            dir="ltr"
            data-testid="rate-ovr-preview"
            className="font-score text-4xl font-extrabold leading-none tabular-nums text-ink"
          >
            {previewOvr}
          </span>
        </div>

        {/* Preset chips */}
        <div className="flex flex-wrap gap-2">
          {PRESET_KEYS.map((key) => (
            <Chip key={key} selected={activePreset === key} onClick={() => applyPreset(key)}>
              {t(`v2.card.presets.${key}`)}
            </Chip>
          ))}
        </div>

        {/* 6 Attribute Sliders */}
        <div className="flex flex-col gap-3.5">
          {STAT_KEYS.map((k) => {
            const val = draft[k];
            const inputId = `rate-slider-${k}`;
            return (
              <div key={k} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={inputId} className="text-sm font-medium text-ink">
                    {t(`v2.card.statNames.${k}`)}{" "}
                    <span className="text-xs uppercase text-ink-muted">({t(`v2.card.stats.${k}`)})</span>
                  </label>
                  <span dir="ltr" className="font-score text-xl font-bold leading-none tabular-nums text-ink">
                    {val}
                  </span>
                </div>
                <input
                  id={inputId}
                  type="range"
                  min={40}
                  max={99}
                  step={1}
                  value={val}
                  onChange={(e) => setStat(k, Number(e.target.value))}
                  className="h-2 w-full cursor-pointer accent-brand"
                  data-testid={`slider-${k}`}
                />
              </div>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
