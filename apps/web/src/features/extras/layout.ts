// Pure tray-layout logic (PLAN_V2 §5): which modules sit on which surface, in which order. No React, no I/O, so the
// reducer and the drag preview are unit-tested in isolation (layout.test.ts).
import { DEFAULT_EXTRAS_LAYOUT, EXTRAS_MODULES, SURFACE_MODULES, type ExtrasLayout, type ExtrasSurface, type ModuleId } from "@pw/contracts";

export type { ExtrasLayout, ExtrasSurface, ModuleId };

export const LOCAL_LAYOUT_KEY = "pw.extras.layout";

const isModule = (v: unknown): v is ModuleId => typeof v === "string" && (EXTRAS_MODULES as readonly string[]).includes(v);

/** Keeps only modules allowed on the surface, first occurrence wins. */
export function sanitizeSurface(surface: ExtrasSurface, ids: readonly unknown[]): ModuleId[] {
  const allowed = SURFACE_MODULES[surface];
  const out: ModuleId[] = [];
  for (const id of ids) if (isModule(id) && allowed.includes(id) && !out.includes(id)) out.push(id);
  return out;
}

/** Any value (local storage, an old server row) → a valid layout; unknown shapes fall back to the defaults. */
export function sanitizeLayout(v: unknown): ExtrasLayout {
  const s = (v as { surfaces?: Record<string, unknown> } | null)?.surfaces;
  if (!s || typeof s !== "object") return cloneLayout(DEFAULT_EXTRAS_LAYOUT);
  const pick = (surface: ExtrasSurface) => (Array.isArray(s[surface]) ? sanitizeSurface(surface, s[surface] as unknown[]) : [...DEFAULT_EXTRAS_LAYOUT.surfaces[surface]]);
  return { surfaces: { playHome: pick("playHome"), gamePage: pick("gamePage") } };
}

export const cloneLayout = (l: ExtrasLayout): ExtrasLayout => ({ surfaces: { playHome: [...l.surfaces.playHome], gamePage: [...l.surfaces.gamePage] } });

/** Modules the tray offers for a surface: allowed there and not placed yet, in the canonical order. */
export function trayModules(surface: ExtrasSurface, placed: readonly ModuleId[]): ModuleId[] {
  return SURFACE_MODULES[surface].filter((id) => !placed.includes(id));
}

export type LayoutAction =
  | { type: "set"; layout: ExtrasLayout }
  | { type: "add"; surface: ExtrasSurface; id: ModuleId; index?: number }
  | { type: "move"; surface: ExtrasSurface; id: ModuleId; to: number }
  | { type: "remove"; surface: ExtrasSurface; id: ModuleId }
  | { type: "reorder"; surface: ExtrasSurface; ids: readonly ModuleId[] }
  | { type: "reset" };

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function withSurface(state: ExtrasLayout, surface: ExtrasSurface, ids: ModuleId[]): ExtrasLayout {
  const cur = state.surfaces[surface];
  if (cur.length === ids.length && cur.every((x, i) => x === ids[i])) return state; // unchanged → same object
  return { surfaces: { ...state.surfaces, [surface]: ids } };
}

/** The one place layout changes happen. Invalid moves (not allowed, unknown id) return the same state object. */
export function layoutReducer(state: ExtrasLayout, action: LayoutAction): ExtrasLayout {
  switch (action.type) {
    case "set":
      return sanitizeLayout(action.layout);
    case "reset":
      return cloneLayout(DEFAULT_EXTRAS_LAYOUT);
    case "add": {
      const cur = state.surfaces[action.surface];
      if (!SURFACE_MODULES[action.surface].includes(action.id)) return state;
      const without = cur.filter((x) => x !== action.id);
      const at = clamp(action.index ?? without.length, 0, without.length);
      return withSurface(state, action.surface, [...without.slice(0, at), action.id, ...without.slice(at)]);
    }
    case "move": {
      const cur = state.surfaces[action.surface];
      const from = cur.indexOf(action.id);
      if (from < 0) return state;
      const next = cur.filter((x) => x !== action.id);
      const at = clamp(action.to, 0, next.length);
      next.splice(at, 0, action.id);
      return withSurface(state, action.surface, next);
    }
    case "remove": {
      const cur = state.surfaces[action.surface];
      if (!cur.includes(action.id)) return state;
      return withSurface(state, action.surface, cur.filter((x) => x !== action.id));
    }
    case "reorder":
      return withSurface(state, action.surface, sanitizeSurface(action.surface, action.ids));
  }
}

export const sameLayout = (a: ExtrasLayout, b: ExtrasLayout): boolean =>
  (["playHome", "gamePage"] as const).every((s) => a.surfaces[s].length === b.surfaces[s].length && a.surfaces[s].every((x, i) => x === b.surfaces[s][i]));

// ── Drag preview (two containers: the zone and the tray) ────────────────────

export type ContainerId = "zone" | "tray";
export type Containers = Record<ContainerId, ModuleId[]>;

/** Which container holds `id` — either a module id or a container id itself (dropping on an empty list). */
export function containerOf(c: Containers, id: string): ContainerId | null {
  if (id === "zone" || id === "tray") return id;
  if (c.zone.includes(id as ModuleId)) return "zone";
  if (c.tray.includes(id as ModuleId)) return "tray";
  return null;
}

/**
 * Moves the dragged module into the container it is over (multi-container sortable pattern). `overId` is the module
 * under the pointer or a container id; `after` = pointer past the middle of that module (insert after it).
 * Returns the same object when nothing changes, so callers can skip a re-render.
 */
export function moveAcross(c: Containers, activeId: ModuleId, overId: string, after = false): Containers {
  const from = containerOf(c, activeId);
  const to = containerOf(c, overId);
  if (!from || !to || from === to) return c;
  const target = c[to];
  let index = overId === to ? target.length : target.indexOf(overId as ModuleId) + (after ? 1 : 0);
  index = clamp(index, 0, target.length);
  return {
    ...c,
    [from]: c[from].filter((x) => x !== activeId),
    [to]: [...target.slice(0, index), activeId, ...target.slice(index)],
  } as Containers;
}

/** Same-container reorder at drop time. */
export function reorderWithin(c: Containers, activeId: ModuleId, overId: string): Containers {
  const box = containerOf(c, activeId);
  if (!box || containerOf(c, overId) !== box || overId === box) return c;
  const list = c[box];
  const from = list.indexOf(activeId);
  const to = list.indexOf(overId as ModuleId);
  if (from < 0 || to < 0 || from === to) return c;
  const next = [...list];
  next.splice(from, 1);
  next.splice(to, 0, activeId);
  return { ...c, [box]: next };
}
