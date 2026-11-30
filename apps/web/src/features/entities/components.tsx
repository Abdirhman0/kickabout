// Shared entity bits for the League and Country pages (player/club profiles live in features/discover).
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { CountryDetail, LeagueDetail } from "@pw/contracts";
import { TeamCrest, cx } from "@pw/ui";
import { get, qs } from "../../lib/api.ts";

export { Flag } from "../discover/ui.tsx";

export const useLeague = (id: string, season?: number) =>
  useQuery({ queryKey: ["league", id, season], queryFn: () => get<LeagueDetail>(`/leagues/${id}${qs({ season })}`), staleTime: 60_000 });
export const useCountry = (iso2: string) => useQuery({ queryKey: ["country", iso2], queryFn: () => get<CountryDetail>(`/countries/${iso2}`), staleTime: 60_000 });

/** Locale number formatting with Latin digits (sports convention, §11.9). */
export function useNum() {
  const { i18n } = useTranslation();
  const f = new Intl.NumberFormat(`${i18n.language}-u-nu-latn`);
  return (n: number) => f.format(n);
}

export function TeamLink({ id, name, shortName, logoUrl, className }: { id: string; name: string; shortName: string; logoUrl?: string | null; className?: string }) {
  return (
    <Link to="/discover/team/$id" params={{ id }} className={cx("inline-flex min-h-11 min-w-0 items-center gap-2.5 text-ink underline-offset-4 hover:underline", className)}>
      <TeamCrest name={name} shortName={shortName} logoUrl={logoUrl} size={24} />
      <bdi className="truncate">{name}</bdi>
    </Link>
  );
}
