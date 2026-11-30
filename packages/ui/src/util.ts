import { useEffect, useState } from "react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Deterministic hash → [0, 2^32). */
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Up to two initials ("Ada Lovelace" → "AL"); works for Arabic/Turkish too (first code point per word). */
export function initials(name: string): string {
  // Arabic script joins letters, so two initials read as a word — use one
  const n = /[؀-ۿ]/.test(name) ? 1 : 2;
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, n);
  return parts.map((p) => Array.from(p)[0]!.toLocaleUpperCase()).join("") || "?";
}

/** Reactive media query (SSR/jsdom safe → false). */
export function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  const [match, setMatch] = useState(get);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/** ≤ 768 px = phone layout (bottom tab bar, bottom sheets). */
export const MOBILE_QUERY = "(max-width: 768px)";
export const useIsMobile = () => useMediaQuery(MOBILE_QUERY);

/** Current document direction, kept in sync with <html dir>. */
export function useDocumentDir(): "ltr" | "rtl" {
  const read = () => (typeof document !== "undefined" && document.documentElement.dir === "rtl" ? "rtl" : "ltr");
  const [dir, setDir] = useState<"ltr" | "rtl">(read);
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const mo = new MutationObserver(() => setDir(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    return () => mo.disconnect();
  }, []);
  return dir;
}

/**
 * First day of the week for a UI locale (0 = Sunday … 6 = Saturday).
 * Arabic (Kuwait/Gulf) → Saturday; Turkish and British English → Monday; US English → Sunday.
 */
export function weekStartFor(locale: string): 0 | 1 | 6 {
  const l = locale.toLowerCase();
  if (l === "ar" || l.startsWith("ar-")) return 6;
  if (l === "en-us") return 0;
  return 1;
}
