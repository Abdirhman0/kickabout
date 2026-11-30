import type { Position, SideSize } from "./types.ts";

/** Outfield lines from back to front, e.g. "3-2-1" = 3 DEF, 2 MID, 1 FWD (+ GK). */
export const FORMATIONS: Record<SideSize, readonly string[]> = {
  7: ["3-2-1", "2-3-1", "3-1-2"],
  6: ["2-2-1", "2-1-2"],
};

export const LINE_POSITION: readonly Position[] = ["DEF", "MID", "FWD"];

export function parseFormation(formation: string): number[] {
  const lines = formation.split("-").map((n) => Number(n));
  if (!lines.length || lines.some((n) => !Number.isInteger(n) || n < 1)) throw new Error(`bad formation ${formation}`);
  return lines;
}

export function isValidFormation(formation: string, sideSize: SideSize): boolean {
  return FORMATIONS[sideSize].includes(formation) && parseFormation(formation).reduce((a, b) => a + b, 0) === sideSize - 1;
}

/**
 * Slots for a formation on a vertical pitch (x 0–100 left→right, y 0 = own goal line → 100).
 * Slot 0 is the GK; then each line from back to front, spread evenly across the width.
 */
export function formationSlots(formation: string): { x: number; y: number; position: Position }[] {
  const lines = parseFormation(formation);
  const slots: { x: number; y: number; position: Position }[] = [{ x: 50, y: 8, position: "GK" }];
  const top = 82;
  const bottom = 28;
  lines.forEach((count, li) => {
    const y = lines.length === 1 ? (top + bottom) / 2 : bottom + ((top - bottom) * li) / (lines.length - 1);
    for (let i = 0; i < count; i++) {
      const x = count === 1 ? 50 : 18 + (64 * i) / (count - 1);
      slots.push({ x: Math.round(x), y: Math.round(y), position: LINE_POSITION[Math.min(li, 2)]! });
    }
  });
  return slots;
}
