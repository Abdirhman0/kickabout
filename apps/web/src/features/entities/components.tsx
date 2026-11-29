// Shared entity UI (entity pages + Explore side panel, §11.6 / §10.4).
import "flag-icons/css/flag-icons.min.css";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Network } from "lucide-react";
import type { CountryDetail, LeagueDetail, PlayerDetail, PlayerPosition, SquadResponse, TeamDetail, TransfersResponse } from "@pw/contracts";
import { Crest, Monogram, cx } from "@pw/ui";
import { get, qs } from "../../lib/api.ts";

// ── data hooks ───────────────────────────────────────────────────────────────
export const useTeam = (id: string) => useQuery({ queryKey: ["team", id], queryFn: () => get<TeamDetail>(`/teams/${id}`), staleTime: 60_000 });
export const useSquad = (id: string, season: number | undefined) =>
  useQuery({ queryKey: ["squad", id, season], queryFn: () => get<SquadResponse>(`/teams/${id}/squad${qs({ season })}`), staleTime: 60_000 });
export const useTransfers = (id: string, season: number | undefined) =>
  useQuery({ queryKey: ["transfers", id, season], queryFn: () => get<TransfersResponse>(`/teams/${id}/transfers${qs({ season })}`), staleTime: 60_000 });
export const usePlayer = (id: string) => useQuery({ queryKey: ["player", id], queryFn: () => get<PlayerDetail>(`/players/${id}`), staleTime: 60_000 });
export const useLeague = (id: string, season?: number) =>
  useQuery({ queryKey: ["league", id, season], queryFn: () => get<LeagueDetail>(`/leagues/${id}${qs({ season })}`), staleTime: 60_000 });
export const useCountry = (iso2: string) => useQuery({ queryKey: ["country", iso2], queryFn: () => get<CountryDetail>(`/countries/${iso2}`), staleTime: 60_000 });

// ── primitives ───────────────────────────────────────────────────────────────
/** SVG flag via flag-icons (MIT) — never emoji. */
export function Flag({ iso2, className }: { iso2: string | null | undefined; className?: string }) {
  if (!iso2) return null;
  return <span aria-hidden className={cx(`fi fi-${iso2.toLowerCase()} shrink-0 rounded-[2px]`, className)} style={{ width: "1.33em", lineHeight: "1em" }} />;
}

export function Facts({ items }: { items: Array<{ label: string; value: ReactNode } | null | undefined | false> }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-6 gap-y-3">
      {items.filter(Boolean).map((it) => {
        const { label, value } = it as { label: string; value: ReactNode };
        return (
          <div key={label} className="min-w-0">
            <dt className="text-[12px] text-text-lo uppercase tracking-[0.04em]">{label}</dt>
            <dd className="text-[14px] text-text-hi truncate">{value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Goals per career stint — one polyline, no fill/gradient (§12). */
export function Sparkline({ values, width = 120, height = 28, label }: { values: number[]; width?: number; height?: number; label: string }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="rtl:-scale-x-100">
      <line x1="0" y1={height - 1} x2={width} y2={height - 1} stroke="var(--line)" strokeWidth="1" />
      <polyline points={pts} fill="none" stroke="var(--goal)" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export function OpenInGraph({ id, season }: { id: string; season?: number }) {
  const { t } = useTranslation("entities");
  return (
    <Link
      to="/explore"
      search={{ focus: id, season }}
      className="inline-flex items-center gap-2 h-9 px-3 rounded-sm border border-line bg-bg-2 text-[14px] text-text-hi hover:border-text-lo"
      data-testid="open-in-graph"
    >
      <Network size={16} strokeWidth={1.5} aria-hidden />
      {t("common.openInGraph")}
    </Link>
  );
}

/** Locale number formatting with Latin digits (sports convention, §11.9). */
export function useNum() {
  const { i18n } = useTranslation();
  const f = new Intl.NumberFormat(`${i18n.language}-u-nu-latn`);
  return (n: number) => f.format(n);
}

export const years = (start: number | null, end: number | null, present: string) =>
  start === null && end === null ? "—" : `${start ?? "?"}–${end ?? present}`;

export function PositionLabel({ pos }: { pos: PlayerPosition }) {
  const { t } = useTranslation("entities");
  return <>{t(`position.${pos}`)}</>;
}

export function TeamLink({ id, name, shortName, logoUrl, className }: { id: string; name: string; shortName: string; logoUrl?: string | null; className?: string }) {
  return (
    <Link to="/team/$id" params={{ id }} className={cx("inline-flex items-center gap-2 min-w-0 hover:text-info", className)}>
      <Crest name={name} shortName={shortName} logoUrl={logoUrl} size={18} />
      <span className="truncate">{name}</span>
    </Link>
  );
}

// ── summaries (used by Explore's side panel) ─────────────────────────────────
export function TeamSummary({ id, compact = false }: { id: string; compact?: boolean }) {
  const { t } = useTranslation("entities");
  const num = useNum();
  const q = useTeam(id);
  if (!q.data) return null;
  const team = q.data;
  return (
    <div className="flex flex-col gap-4" data-testid="team-summary">
      <div className="flex items-center gap-3 min-w-0">
        <Crest name={team.name} shortName={team.shortName} logoUrl={team.logoUrl} size={compact ? 32 : 48} />
        <div className="min-w-0">
          <h2 className={cx("font-display uppercase tracking-[0.04em] truncate", compact ? "text-[20px]" : "text-[32px] leading-[1.1]")}>{team.name}</h2>
          <div className="flex items-center gap-2 text-text-md text-[13px]">
            <Flag iso2={team.country?.iso2} />
            <span>{team.country?.name}</span>
            {team.league && (
              <>
                <span aria-hidden>·</span>
                <Link to="/league/$id" params={{ id: team.league.id }} className="hover:text-info truncate">
                  {team.league.name}
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
      <Facts
        items={[
          team.founded !== null && { label: t("team.founded"), value: <span className="font-mono">{team.founded}</span> },
          team.venue && { label: t("team.venue"), value: team.venue.name },
          !!team.venue?.capacity && { label: t("team.capacity"), value: <span className="font-mono">{num(team.venue!.capacity!)}</span> },
        ]}
      />
    </div>
  );
}

export function PlayerSummary({ id, compact = false }: { id: string; compact?: boolean }) {
  const { t } = useTranslation("entities");
  const q = usePlayer(id);
  if (!q.data) return null;
  const p = q.data;
  return (
    <div className="flex flex-col gap-4" data-testid="player-summary">
      <div className="flex items-center gap-3 min-w-0">
        <Monogram name={p.name} size={compact ? 32 : 48} />
        <div className="min-w-0">
          <h2 className={cx("font-display uppercase tracking-[0.04em] truncate", compact ? "text-[20px]" : "text-[32px] leading-[1.1]")}>{p.name}</h2>
          <div className="flex items-center gap-2 text-text-md text-[13px]">
            <Flag iso2={p.nationality?.iso2} />
            <span>{p.nationality?.name}</span>
            {p.position !== "UNK" && (
              <>
                <span aria-hidden>·</span>
                <PositionLabel pos={p.position} />
              </>
            )}
          </div>
        </div>
      </div>
      <Facts
        items={[
          p.age !== null && { label: t("player.age"), value: <span className="font-mono">{p.age}</span> },
          p.heightCm !== null && { label: t("player.height"), value: <span className="font-mono">{t("player.heightValue", { cm: p.heightCm })}</span> },
          p.currentTeam && { label: t("player.currentClub"), value: <TeamLink {...p.currentTeam} /> },
        ]}
      />
    </div>
  );
}
