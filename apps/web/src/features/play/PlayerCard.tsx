import { useTranslation } from "react-i18next";
import type { PlayerCardDTO, PlayerCardStats } from "@pw/contracts";
import { cx, GeneratedCrest, initials, KIT_COLOURS } from "@pw/ui";
import { RatingBadge } from "../league/RatingBadge.tsx";

const STAT_KEYS: (keyof PlayerCardStats)[] = ["pac", "sho", "pas", "dri", "def", "phy"];

/**
 * Kickabout player card — our own design (not a FIFA lookalike): a pitch-green header band with the chalk-line
 * centre-circle motif, the overall in Big Shoulders, the season match rating badge, and a 2×3 skills grid with bars.
 * Built only from theme tokens, so it reads well in light and dark and mirrors in RTL.
 */
export function PlayerCard({ card, compact = false, className }: { card: PlayerCardDTO; compact?: boolean; className?: string }) {
  const { t } = useTranslation("play");
  const [kitBg, kitFg] = KIT_COLOURS[(card.avatarSeed >>> 0) % KIT_COLOURS.length]!;
  const mr = card.matchRating?.average ?? null;
  return (
    <article
      data-testid="player-card"
      aria-label={t("v2.card.cardLabel", { name: card.displayName, ovr: card.ovr })}
      className={cx("w-full overflow-hidden rounded-lg border border-line bg-surface", compact ? "max-w-[220px]" : "max-w-[300px]", className)}
    >
      {/* header band */}
      <div className={cx("relative bg-pitch text-pitch-line", compact ? "px-3 pb-8 pt-3" : "px-4 pb-10 pt-4")}>
        <svg aria-hidden viewBox="0 0 100 40" preserveAspectRatio="none" className="absolute inset-0 size-full opacity-20">
          <g fill="none" stroke="currentColor" strokeWidth="0.5">
            <line x1="0" y1="40" x2="100" y2="40" />
            <circle cx="50" cy="40" r="16" />
            <line x1="50" y1="0" x2="50" y2="40" />
          </g>
        </svg>
        <div className="relative flex items-start justify-between">
          <div className="flex flex-col items-start" data-testid="card-ovr">
            <span className={cx("font-display font-extrabold leading-none tabular-nums", compact ? "text-4xl" : "text-5xl")}>{card.ovr}</span>
            <span className="mt-1 rounded bg-pitch-line/15 px-1.5 py-0.5 text-xs font-semibold">{t(`v2.card.positions.${card.position}`)}</span>
          </div>
          {mr != null && (
            <span className="flex flex-col items-end gap-0.5 text-xs opacity-90">
              <RatingBadge rating={{ value: mr, source: "combined", selfValue: null, teammateAverage: null, teammateCount: 0 }} className="text-xs" />
              {t("v2.card.matchRatingShort")}
            </span>
          )}
        </div>
      </div>
      {/* avatar overlapping the band */}
      <div className={cx("relative z-10 flex flex-col items-center px-4 text-center", compact ? "-mt-7 pb-3" : "-mt-9 pb-4")}>
        <span
          aria-hidden
          className={cx("grid shrink-0 aspect-square place-items-center overflow-hidden rounded-full border-4 border-surface font-display font-extrabold", compact ? "size-14 text-xl" : "size-[72px] text-2xl")}
          style={{ background: kitBg, color: kitFg }}
        >
          {initials(card.displayName)}
        </span>
        <h3 className={cx("mt-2 line-clamp-1 font-semibold text-ink", compact ? "text-base" : "text-lg")}>
          <bdi>{card.displayName}</bdi>
        </h3>
        {(card.primaryGroup || card.areaLabel) && (
          <p className="mt-0.5 flex items-center justify-center gap-1.5 text-xs text-ink-muted">
            {card.primaryGroup && <GeneratedCrest seed={card.primaryGroup.crestSeed} code={card.primaryGroup.shortCode} size={16} />}
            <bdi className="truncate">{card.primaryGroup?.name ?? card.areaLabel}</bdi>
          </p>
        )}
        {/* skills */}
        <dl className={cx("mt-3 grid w-full grid-cols-2 gap-x-4", compact ? "gap-y-1.5" : "gap-y-2.5")}>
          {STAT_KEYS.map((k) => (
            <div key={k} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-xs font-medium text-ink-muted">{t(`v2.card.stats.${k}`)}</dt>
                <dd className="font-display text-base font-bold tabular-nums text-ink">{card.stats[k]}</dd>
              </div>
              <span aria-hidden className="h-1 overflow-hidden rounded-full bg-surface-3">
                <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(0, Math.min(100, ((card.stats[k] - 40) / 59) * 100))}%` }} />
              </span>
            </div>
          ))}
        </dl>
        {/* pickup career: games · goals · assists · man of the match */}
        {card.career && (
          <dl className="mt-3 grid w-full grid-cols-4 gap-1 border-t border-line pt-2.5" data-testid="card-career">
            {(
              [
                ["games", card.career.games],
                ["goals", card.career.goals],
                ["assists", card.career.assists],
                ["motm", card.career.motm],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex flex-col items-center">
                <dd className="order-1 font-display text-base font-bold tabular-nums text-ink" dir="ltr">{v}</dd>
                <dt className="order-2 text-xs text-ink-muted">{t(`stats.short.${k}`)}</dt>
              </div>
            ))}
          </dl>
        )}
      </div>
    </article>
  );
}
