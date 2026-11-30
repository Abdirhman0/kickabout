import { create } from "zustand";
import { safeStorage } from "../../lib/storage.ts";
import { isView, type ViewKey } from "./model.ts";

/**
 * Primary / secondary Matches view. `me.prefs` has no field for it (only the v1 `globe` boolean), so the choice lives in
 * safeStorage per device (DECISIONS "v2 Matches UI"). v1 hint: `me.prefs.globe === false` or a stored v1 view "list"
 * moves the globe out of the secondary slot when nothing was chosen yet.
 */
export const PRIMARY_KEY = "pw.matches.primary";
export const SECONDARY_KEY = "pw.matches.secondary";
const PINS_KEY = "pw.matches.pins";
const COLLAPSED_KEY = "pw.matches.collapsed";

export type ViewPrefs = { primary: ViewKey; secondary: ViewKey };
export const DEFAULT_PREFS: ViewPrefs = { primary: "competition", secondary: "globe" };

export function readPrefs(get: (k: string) => string | null = safeStorage.get, globePref?: boolean): ViewPrefs {
  const p = get(PRIMARY_KEY);
  const s = get(SECONDARY_KEY);
  const primary = isView(p) ? p : DEFAULT_PREFS.primary;
  let secondary: ViewKey = isView(s) ? s : globePref === false ? "timeline" : DEFAULT_PREFS.secondary;
  if (secondary === primary) secondary = primary === "competition" ? "globe" : "competition";
  return { primary, secondary };
}

/** Setting one slot to the other's view swaps them (the two are always different). */
export function nextPrefs(cur: ViewPrefs, slot: keyof ViewPrefs, v: ViewKey): ViewPrefs {
  const other = slot === "primary" ? "secondary" : "primary";
  if (cur[other] === v) return { [slot]: v, [other]: cur[slot] } as ViewPrefs;
  return { ...cur, [slot]: v };
}

const readSet = (k: string) => {
  try {
    const v = JSON.parse(safeStorage.get(k) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set<string>();
  }
};

type Store = ViewPrefs & {
  /** locally pinned competition ids (guests and members alike; members' followed leagues count as pinned too) */
  pins: Set<string>;
  collapsed: Set<string>;
  set: (slot: keyof ViewPrefs, v: ViewKey) => void;
  togglePin: (id: string) => void;
  toggleCollapsed: (id: string) => void;
};

export const useMatchPrefs = create<Store>((set, get) => ({
  ...readPrefs(),
  pins: readSet(PINS_KEY),
  collapsed: readSet(COLLAPSED_KEY),
  set: (slot, v) => {
    const next = nextPrefs({ primary: get().primary, secondary: get().secondary }, slot, v);
    safeStorage.set(PRIMARY_KEY, next.primary);
    safeStorage.set(SECONDARY_KEY, next.secondary);
    set(next);
  },
  togglePin: (id) => {
    const pins = new Set(get().pins);
    if (!pins.delete(id)) pins.add(id);
    safeStorage.set(PINS_KEY, JSON.stringify([...pins]));
    set({ pins });
  },
  toggleCollapsed: (id) => {
    const collapsed = new Set(get().collapsed);
    if (!collapsed.delete(id)) collapsed.add(id);
    safeStorage.set(COLLAPSED_KEY, JSON.stringify([...collapsed]));
    set({ collapsed });
  },
}));

/** Applies the v1 `prefs.globe` hint once the profile is known (only when the user never chose a secondary view). */
export function applyGlobeHint(globePref: boolean | undefined) {
  if (globePref !== false || safeStorage.get(SECONDARY_KEY)) return;
  const s = useMatchPrefs.getState();
  if (s.secondary === "globe") useMatchPrefs.setState(readPrefs(safeStorage.get, false));
}
