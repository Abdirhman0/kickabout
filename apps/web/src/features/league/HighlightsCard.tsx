import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, VideoCamera } from "@phosphor-icons/react";
import type { Match } from "@pw/league";

/**
 * Highlights card at the top of Details. With a `highlightUrl` it plays inline;
 * without one it shows a placeholder thumbnail (amateur matches often have no video yet).
 */
export function HighlightsCard({ match, title }: { match: Match; title: string }) {
  const { t } = useTranslation("league");
  const [playing, setPlaying] = useState(false);
  const has = !!match.highlightUrl;
  if (has && playing) {
    return (
      <video className="aspect-video w-full rounded-2xl bg-black" src={match.highlightUrl} controls autoPlay playsInline aria-label={t("details.highlights")} />
    );
  }
  return (
    <button
      type="button"
      disabled={!has}
      onClick={() => setPlaying(true)}
      className="group relative flex aspect-[21/9] max-h-52 w-full items-center justify-center overflow-hidden rounded-2xl border border-line bg-pitch text-start disabled:cursor-default"
      data-testid="highlights-card"
      aria-label={has ? t("details.playHighlights") : t("details.noHighlights")}
    >
      {/* chalk-line pitch motif as the placeholder thumbnail */}
      <svg aria-hidden viewBox="0 0 160 90" className="absolute inset-0 size-full opacity-15" preserveAspectRatio="none">
        <g fill="none" stroke="var(--color-pitch-line)" strokeWidth="0.6">
          <rect x="4" y="4" width="152" height="82" />
          <line x1="80" y1="4" x2="80" y2="86" />
          <circle cx="80" cy="45" r="11" />
          <rect x="4" y="27" width="16" height="36" />
          <rect x="140" y="27" width="16" height="36" />
        </g>
      </svg>
      <span className="relative flex flex-col items-center gap-2 text-pitch-line">
        <span className="grid size-14 place-items-center rounded-full bg-surface text-ink transition-transform group-enabled:group-hover:scale-105">
          {has ? <Play aria-hidden size={26} weight="fill" /> : <VideoCamera aria-hidden size={26} weight="duotone" />}
        </span>
        <span className="text-sm font-medium">{has ? t("details.highlights") : t("details.noHighlights")}</span>
        <span className="text-xs opacity-80">{title}</span>
      </span>
    </button>
  );
}
