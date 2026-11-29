// Pure palette logic (§11.5): item values, Tab group cycling, result actions.
import type { SearchGroup, SearchHit } from "@pw/contracts";

export const itemValue = (group: SearchGroup, h: SearchHit) => `${group}:${h.type}:${h.id}`;

/** Tab → first item of the next group (wraps); Shift+Tab → previous group. */
export function nextGroupValue(groups: Array<{ group: SearchGroup; hits: SearchHit[] }>, current: string, dir: 1 | -1 = 1): string {
  const nonEmpty = groups.filter((g) => g.hits.length);
  if (!nonEmpty.length) return current;
  const gi = nonEmpty.findIndex((g) => current.startsWith(`${g.group}:`));
  const next = nonEmpty[(gi + dir + nonEmpty.length) % nonEmpty.length]!;
  return itemValue(next.group, next.hits[0]!);
}

export type PaletteAction =
  | { kind: "flyTo" }
  | { kind: "focusGraph" }
  | { kind: "navigate"; to: string; params?: Record<string, string>; search?: Record<string, unknown> };

/**
 * Live fixture → registered globe fly-to, else the Live list with the drawer open.
 * In Explore (with the graph mounted) → focus the node. Otherwise → entity page.
 */
export function resolveAction(hit: SearchHit, ctx: { inExplore: boolean; hasFocusGraph: boolean; hasFlyTo: boolean }): PaletteAction {
  if (hit.type === "fixture") return ctx.hasFlyTo ? { kind: "flyTo" } : { kind: "navigate", to: "/live", search: { fixture: hit.id } };
  const graphable = hit.type === "team" || hit.type === "player" || hit.type === "coach" || hit.type === "league" || hit.type === "country";
  if (graphable && ctx.inExplore && ctx.hasFocusGraph) return { kind: "focusGraph" };
  switch (hit.type) {
    case "team":
      return { kind: "navigate", to: "/team/$id", params: { id: hit.id } };
    case "player":
      return { kind: "navigate", to: "/player/$id", params: { id: hit.id } };
    case "league":
      return { kind: "navigate", to: "/league/$id", params: { id: hit.id } };
    case "country":
      return { kind: "navigate", to: "/country/$iso2", params: { iso2: hit.id.toLowerCase() } };
    case "coach":
      return { kind: "navigate", to: "/explore", search: { focus: hit.id } };
    case "moment":
      return { kind: "navigate", to: "/explore/moments" };
    case "pitch":
      return { kind: "navigate", to: "/play/pitches/$id", params: { id: hit.id } };
    case "am_team":
      return { kind: "navigate", to: "/play/teams/$id", params: { id: hit.id } };
    default:
      return { kind: "navigate", to: "/live" };
  }
}
