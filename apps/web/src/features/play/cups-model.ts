// Cup model now lives in @pw/league (shared with the API, which stores cups server-side).
// This file keeps only the legacy browser storage, used once to import cups made before cups were shared.
export * from "@pw/league/cup";
import { isValidCup, type Cup } from "@pw/league/cup";

export const STORAGE_KEY = "ka.cups.v2";

/** Cups saved in this browser by the old local-only version (empty if none). */
export function loadLocalCups(): Cup[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isValidCup) : [];
  } catch {
    return [];
  }
}

export function clearLocalCups(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
