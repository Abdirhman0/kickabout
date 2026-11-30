import { useTranslation } from "react-i18next";
import { ArrowDown, SoccerBall } from "@phosphor-icons/react";
import type { FinalRating, Player } from "@pw/league";
import { Avatar } from "@pw/ui";
import { RatingBadge } from "./RatingBadge.tsx";

/** Player on the pitch: photo, rating badge, shirt number, name; goal / subbed-off / captain markers. */
export function PlayerBubble({ player, rating, flags }: { player: Player; rating: FinalRating | null; flags: { goals: number; subbedOff: number | null; captain: boolean } }) {
  const { t } = useTranslation("league");
  const label = [
    `${player.number} ${player.name}`,
    rating ? t("lineups.rating", { value: rating.value.toFixed(1) }) : null,
    flags.goals ? t("stats.scorersCount", { count: flags.goals }) : null,
    flags.subbedOff ? t("lineups.subbedOff", { minute: flags.subbedOff }) : null,
    flags.captain ? t("lineups.captain") : null,
  ].filter(Boolean).join(", ");
  return (
    <div className="flex w-[76px] flex-col items-center gap-0.5" aria-label={label} role="img" data-testid="pitch-player">
      <div className="relative">
        <Avatar name={player.name} src={player.photo} size={44} className="ring-2 ring-pitch-line/80" />
        {rating && <RatingBadge rating={rating} selfLabel={t("lineups.self")} className="absolute -top-2 -end-3" />}
        {flags.captain && (
          <span className="absolute -top-1 -start-2 grid size-5 place-items-center rounded-full bg-warning-fill text-[10px] font-bold text-warning-fill-ink">C</span>
        )}
        {flags.goals > 0 && (
          <span className="absolute -bottom-1 -start-2 flex items-center rounded-full bg-surface px-0.5 text-ink">
            <SoccerBall aria-hidden size={14} weight="fill" />
            {flags.goals > 1 && <span className="font-display text-[10px] font-bold" dir="ltr">×{flags.goals}</span>}
          </span>
        )}
        {flags.subbedOff != null && (
          <span className="absolute -bottom-1 -end-2 grid size-5 place-items-center rounded-full bg-danger text-danger-ink">
            <ArrowDown aria-hidden size={12} weight="bold" />
          </span>
        )}
      </div>
      <span className="mt-1 flex max-w-full items-center gap-1 rounded bg-black/35 px-1 text-[11px] leading-4 text-white">
        <span className="font-display font-bold tabular-nums">{player.number}</span>
        <bdi className="truncate">{player.name.split(" ").at(-1)}</bdi>
      </span>
    </div>
  );
}
