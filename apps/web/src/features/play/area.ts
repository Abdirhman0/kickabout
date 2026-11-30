import { useTranslation } from "react-i18next";
import { useAuthActions, useMe } from "../../lib/auth.ts";
import { QUICK_AREAS, roundArea, useFirstRun, type HomeArea } from "../../lib/firstRun.ts";

/**
 * The area Play shows: the profile home (logged in), else the area picked in the welcome flow, else nothing (the
 * screen shows a city picker). Changing it writes back to the same place.
 */
export function useArea(): { area: HomeArea | null; loading: boolean; loggedIn: boolean; setArea: (a: HomeArea) => void } {
  const { data: me, isLoading } = useMe();
  const local = useFirstRun((s) => s.home);
  const setLocal = useFirstRun((s) => s.setHome);
  const { update } = useAuthActions();
  const area: HomeArea | null = me?.home ? { lat: me.home.lat, lng: me.home.lng, label: me.homeLabel ?? "" } : local;
  const setArea = (a: HomeArea) => {
    const r = { lat: roundArea(a.lat), lng: roundArea(a.lng), label: a.label };
    setLocal(r);
    if (me) update.mutate({ home: { lat: r.lat, lng: r.lng }, homeLabel: r.label });
  };
  return { area, loading: isLoading, loggedIn: !!me, setArea };
}

export function useQuickAreas() {
  const { t } = useTranslation("onboarding");
  return QUICK_AREAS.map((a) => ({ ...a, label: t(`areas.${a.key}`) }));
}

const inTR = (lat: number, lng: number) => lat > 35 && lat < 43 && lng > 25 && lng < 45;
const inUK = (lat: number, lng: number) => lat > 49 && lat < 61 && lng > -9 && lng < 3;

/** Currency for a new game from its place (demo regions: Kuwait, Türkiye, UK). */
export function currencyFor(lat: number, lng: number): string {
  if (inTR(lat, lng)) return "TRY";
  if (inUK(lat, lng)) return "GBP";
  return "KWD";
}
export function timezoneFor(lat: number, lng: number): string {
  if (inTR(lat, lng)) return "Europe/Istanbul";
  if (inUK(lat, lng)) return "Europe/London";
  if (lat > 28 && lat < 31 && lng > 46 && lng < 49) return "Asia/Kuwait";
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
/** Minor units per major unit (KWD has 3 decimals). */
export const minorFactor = (cur: string) => (cur === "KWD" || cur === "BHD" || cur === "OMR" ? 1000 : 100);
