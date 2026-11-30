// ┌──────────────────────────────────────────────────────────────────────────┐
// │ EXTRAS MOUNT POINT (PLAN_V2 §5). The Extras workstream replaces this     │
// │ placeholder with the drag-and-drop tray modules. Play screens render     │
// │ <ExtrasZone surface="playHome" /> and <ExtrasZone surface="gamePage"     │
// │ At merge: `export { ExtrasZone } from "../extras/ExtrasZone.tsx"`.       │
// │ gameId={id} />; until then it renders nothing visible.                    │
// └──────────────────────────────────────────────────────────────────────────┘
export type ExtrasSurface = "playHome" | "gamePage";

export type ExtrasZoneProps = {
  surface: ExtrasSurface;
  /** The game page passes its id. */
  gameId?: string;
};

/** Empty placeholder — intentionally renders nothing visible (keeps a stable hook for tests and the Extras work). */
export function ExtrasZone({ surface }: ExtrasZoneProps) {
  return <div data-extras-zone={surface} hidden />;
}
