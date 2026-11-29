import { create } from "zustand";
import type { ThemePref } from "@pw/ui";
import { safeStorage } from "./storage.ts";

/** Key shared with the inline pre-paint script in index.html. */
export const THEME_KEY = "pw.theme";

const read = (): ThemePref => {
  const v = safeStorage.get(THEME_KEY);
  return v === "light" || v === "dark" ? v : "system";
};

/** "system" removes data-theme so tokens.css follows prefers-color-scheme; light/dark force it. */
export function applyTheme(pref: ThemePref): void {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  if (pref === "system") el.removeAttribute("data-theme");
  else el.setAttribute("data-theme", pref);
}

export function resolvedTheme(pref: ThemePref): "light" | "dark" {
  if (pref !== "system") return pref;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export const useTheme = create<{ pref: ThemePref; setPref: (p: ThemePref) => void }>((set) => ({
  pref: read(),
  setPref: (pref) => {
    if (pref === "system") safeStorage.remove(THEME_KEY);
    else safeStorage.set(THEME_KEY, pref);
    applyTheme(pref);
    set({ pref });
  },
}));

applyTheme(read());
