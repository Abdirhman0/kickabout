import { create } from "zustand";

export type Toast = { id: string; tone: "goal" | "info" | "warn" | "turf"; title: string; body?: string; href?: string };

export const useToasts = create<{ toasts: Toast[]; push: (t: Omit<Toast, "id">) => void; dismiss: (id: string) => void }>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = Math.random().toString(36).slice(2);
    set({ toasts: [...get().toasts.slice(-3), { ...t, id }] });
    setTimeout(() => get().dismiss(id), 6000);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
}));

export const usePalette = create<{ open: boolean; setOpen: (o: boolean) => void; toggle: () => void }>((set, get) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set({ open: !get().open }),
}));

export const useDevPanel = create<{ open: boolean; setOpen: (o: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Feature registry: the Explore graph registers a focus handler so the palette can focus nodes (§11.5). */
export const usePaletteTargets = create<{
  focusGraphNode: ((entityId: string) => void) | null;
  flyToFixture: ((fixtureId: string) => void) | null;
  set: (p: Partial<{ focusGraphNode: ((id: string) => void) | null; flyToFixture: ((id: string) => void) | null }>) => void;
}>((set) => ({ focusGraphNode: null, flyToFixture: null, set: (p) => set(p) }));

/**
 * One in-app toast per key (e.g. `goal:{fixtureId}:{h}-{a}`, §8.7) across producers: the live room (local goal toast)
 * and the user room (notify-worker toast). Returns true for the first claim within 10 minutes.
 */
const claimedToasts = new Map<string, number>();
export function claimToastKey(key: string, now = Date.now()): boolean {
  for (const [k, at] of claimedToasts) if (now - at > 600_000) claimedToasts.delete(k);
  if (claimedToasts.has(key)) return false;
  claimedToasts.set(key, now);
  return true;
}
