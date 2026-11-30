import { useTranslation } from "react-i18next";
import type { PlayerCardDTO, PlayerCardStats } from "@pw/contracts";
import { cx, GeneratedCrest, initials, KIT_COLOURS } from "@pw/ui";

const STAT_KEYS: (keyof PlayerCardStats)[] = ["pac", "sho", "pas", "dri", "def", "phy"];

const SHIELD_CLIP =
  "polygon(12% 3.5%, 50% 0%, 88% 3.5%, 100% 9%, 100% 77%, 88% 85%, 50% 100%, 12% 85%, 0% 77%, 0% 9%)";

/**
 * FIFA Ultimate Team-style shield card styled to Kickabout's Matchday Paper aesthetic:
 * warm parchment/gold foil, subtle diagonal printed-programme lines, high-contrast ink (#16181A),
 * and Pitch Green (#0F5B3A) accents. Fixed ink/foil palette so it shines in both light and dark themes.
 */
export function PlayerCard({
  card,
  compact = false,
  className,
}: {
  card: PlayerCardDTO;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation("play");
  const [kitBg, kitFg] = KIT_COLOURS[(card.avatarSeed >>> 0) % KIT_COLOURS.length]!;
  const posLabel = t(`v2.card.positions.${card.position}`);

  return (
    <div
      data-testid="player-card"
      className={cx(
        "relative w-full select-none aspect-[3/4.2]",
        compact ? "max-w-[196px]" : "max-w-[270px]",
        "drop-shadow-[0_14px_28px_rgba(22,24,26,0.22)] dark:drop-shadow-[0_16px_32px_rgba(0,0,0,0.55)]",
        className,
      )}
    >
      <div
        className="relative flex h-full w-full flex-col overflow-hidden text-[#16181A]"
        style={{
          clipPath: SHIELD_CLIP,
          background:
            "radial-gradient(110% 70% at 50% 14%, #FFF6D6 0%, transparent 58%), linear-gradient(155deg, #F6E9C2 0%, #E7CE8A 42%, #F3E4B6 68%, #D2AE5B 100%)",
        }}
      >
        {/* Subtle diagonal printed-programme lines */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "repeating-linear-gradient(135deg, rgba(15, 91, 58, 0.055) 0px, rgba(15, 91, 58, 0.055) 1px, transparent 1px, transparent 8px)",
          }}
        />

        {/* Crisp shield double border */}
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          <polygon
            points="12,3.5 50,0 88,3.5 100,9 100,77 88,85 50,100 12,85 0,77 0,9"
            fill="none"
            stroke="#8B6B23"
            strokeOpacity="0.45"
            strokeWidth="1.8"
            vectorEffect="non-scaling-stroke"
          />
          <polygon
            points="12.9,4.8 50,1.5 87.1,4.8 98.5,9.9 98.5,76.3 87.1,84 50,98.5 12.9,84 1.5,76.3 1.5,9.9"
            fill="none"
            stroke="#0F5B3A"
            strokeOpacity="0.4"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {/* Card content */}
        <div
          dir="ltr"
          className={cx("relative z-10 flex h-full flex-col", compact ? "px-4 pt-5 pb-6" : "px-6 pt-7 pb-8")}
        >
          {/* Top row: OVR + Position (left) & Player Monogram Avatar (right/center) */}
          <div className={cx("flex items-center justify-between gap-2", compact ? "pt-0.5" : "pt-1")}>
            <div className="flex flex-col items-center">
              <span
                dir="ltr"
                data-testid="card-ovr"
                className={cx(
                  "font-score font-extrabold leading-none tabular-nums text-[#16181A]",
                  compact ? "text-4xl" : "text-5xl",
                )}
              >
                {card.ovr}
              </span>
              <span
                className={cx(
                  "mt-1 inline-flex items-center justify-center rounded-sm bg-[#0F5B3A] font-sans font-semibold uppercase tracking-wider text-white rtl:tracking-normal",
                  compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-xs",
                )}
              >
                {posLabel}
              </span>
            </div>

            <div className="relative flex flex-1 items-center justify-center">
              <div
                aria-hidden
                className={cx(
                  "absolute rounded-full border border-[#0F5B3A]/20 bg-[#0F5B3A]/8",
                  compact ? "size-[62px]" : "size-[86px]",
                )}
              />
              <span
                role="img"
                aria-label={card.displayName}
                className={cx(
                  "relative inline-flex shrink-0 items-center justify-center rounded-full font-display font-extrabold tracking-wide shadow-sm ring-2 ring-[#0F5B3A]/65 rtl:tracking-normal",
                  compact ? "size-[54px] text-2xl" : "size-[74px] text-3xl",
                )}
                style={{ backgroundColor: kitBg, color: kitFg }}
              >
                <span aria-hidden>{initials(card.displayName)}</span>
              </span>
            </div>
          </div>

          {/* Middle banner: Name with hairline dividers */}
          <div className={cx("flex flex-col", compact ? "my-1.5" : "my-2.5")}>
            <span aria-hidden className="h-px w-full bg-[#0F5B3A]/30" />
            <p
              className={cx(
                "line-clamp-2 text-center font-sans font-bold leading-snug text-[#16181A]",
                compact ? "py-0.5 text-sm" : "py-1 text-lg",
              )}
              title={card.displayName}
            >
              <bdi>{card.displayName}</bdi>
            </p>
            <span aria-hidden className="h-px w-full bg-[#0F5B3A]/30" />
          </div>

          {/* 6-Stat Grid */}
          <div className={cx("grid grid-cols-3 text-center", compact ? "gap-x-1.5 gap-y-1" : "gap-x-2 gap-y-1.5")}>
            {STAT_KEYS.map((k) => (
              <div key={k} className="flex flex-col items-center">
                <span
                  className={cx(
                    "font-sans font-semibold uppercase tracking-wider text-[#0F5B3A] rtl:tracking-normal",
                    compact ? "text-[9px]" : "text-[11px]",
                  )}
                >
                  {t(`v2.card.stats.${k}`)}
                </span>
                <span
                  dir="ltr"
                  className={cx(
                    "font-score font-bold leading-none tabular-nums text-[#16181A]",
                    compact ? "text-lg" : "text-2xl",
                  )}
                >
                  {card.stats[k]}
                </span>
              </div>
            ))}
          </div>

          {/* Bottom emblem row: Area label + Primary Group crest */}
          <div className="mt-auto flex items-center justify-center gap-1.5 pt-1">
            {card.primaryGroup && (
              <GeneratedCrest
                seed={card.primaryGroup.crestSeed}
                code={card.primaryGroup.shortCode}
                size={compact ? 22 : 28}
              />
            )}
            {card.areaLabel && (
              <span
                className={cx(
                  "truncate rounded-full border border-[#0F5B3A]/30 bg-[#0F5B3A]/12 font-sans font-medium text-[#0F5B3A]",
                  compact ? "max-w-[72px] px-1.5 py-0.5 text-[9px]" : "max-w-[100px] px-2 py-0.5 text-[11px]",
                )}
              >
                <bdi>{card.areaLabel}</bdi>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
