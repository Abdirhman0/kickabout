import { create } from "zustand";
import { safeStorage } from "./storage.ts";

/**
 * First-run state (PLAN_V2 §1.5). Logged-out visitors keep it in local storage; for logged-in users the area is also
 * saved to their profile (PATCH /api/me home + homeLabel) by the welcome flow, so another device skips the area step.
 */
export type Intent = "play" | "follow" | "both";
export type HomeArea = { lat: number; lng: number; label: string };

export const ONBOARDED_KEY = "pw.onboarded";
export const INTENT_KEY = "pw.intent";
export const HOME_KEY = "pw.home";
export const COACH_KEY = "pw.coach.nav";

/** Privacy: an area, never an exact spot — 3 decimals ≈ 100 m (same rounding as the API). */
export const roundArea = (n: number) => Math.round(n * 1000) / 1000;

function readHome(): HomeArea | null {
  try {
    const v = JSON.parse(safeStorage.get(HOME_KEY) ?? "null") as HomeArea | null;
    return v && Number.isFinite(v.lat) && Number.isFinite(v.lng) ? v : null;
  } catch {
    return null;
  }
}
const readIntent = (): Intent | null => {
  const v = safeStorage.get(INTENT_KEY);
  return v === "play" || v === "follow" || v === "both" ? v : null;
};

type State = {
  onboarded: boolean;
  intent: Intent | null;
  home: HomeArea | null;
  coachSeen: boolean;
  finish: (p: { intent: Intent | null; home: HomeArea | null }) => void;
  skip: () => void;
  setHome: (h: HomeArea | null) => void;
  setIntent: (i: Intent) => void;
  dismissCoach: () => void;
  /** Dev/QA: show the welcome flow and coach marks again. */
  reset: () => void;
};

export const useFirstRun = create<State>((set) => ({
  onboarded: safeStorage.get(ONBOARDED_KEY) === "1",
  intent: readIntent(),
  home: readHome(),
  coachSeen: safeStorage.get(COACH_KEY) === "1",
  finish: ({ intent, home }) => {
    safeStorage.set(ONBOARDED_KEY, "1");
    if (intent) safeStorage.set(INTENT_KEY, intent);
    if (home) safeStorage.set(HOME_KEY, JSON.stringify(home));
    set((s) => ({ onboarded: true, intent: intent ?? s.intent, home: home ?? s.home }));
  },
  skip: () => {
    safeStorage.set(ONBOARDED_KEY, "1");
    set({ onboarded: true });
  },
  setHome: (home) => {
    if (home) safeStorage.set(HOME_KEY, JSON.stringify(home));
    else safeStorage.remove(HOME_KEY);
    set({ home });
  },
  setIntent: (intent) => {
    safeStorage.set(INTENT_KEY, intent);
    set({ intent });
  },
  dismissCoach: () => {
    safeStorage.set(COACH_KEY, "1");
    set({ coachSeen: true });
  },
  reset: () => {
    for (const k of [ONBOARDED_KEY, INTENT_KEY, COACH_KEY]) safeStorage.remove(k);
    set({ onboarded: false, coachSeen: false, intent: null });
  },
}));

/** Where "home" (/) lands: people who only follow matches start on Matches. */
export const homePath = (): "/play" | "/matches" => (useFirstRun.getState().intent === "follow" ? "/matches" : "/play");

/** Quick-pick areas for the welcome map (demo cities: Kuwait first, then Türkiye and the UK). */
export const QUICK_AREAS: { key: string; lat: number; lng: number }[] = [
  { key: "salmiya", lat: 29.338, lng: 48.076 },
  { key: "hawalli", lat: 29.333, lng: 48.029 },
  { key: "jabriya", lat: 29.321, lng: 48.027 },
  { key: "kuwaitCity", lat: 29.376, lng: 47.977 },
  { key: "kadikoy", lat: 40.991, lng: 29.027 },
  { key: "besiktas", lat: 41.043, lng: 29.009 },
  { key: "london", lat: 51.507, lng: -0.128 },
];
