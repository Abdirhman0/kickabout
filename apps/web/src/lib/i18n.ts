import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { NAMESPACES, isRtl, resources, LOCALES, type Locale } from "@pw/i18n";
import { safeStorage } from "./storage.ts";

const stored = safeStorage.get("pw.locale");
const browser = typeof navigator !== "undefined" ? navigator.language.slice(0, 2) : "en";
const initial: Locale = (LOCALES as readonly string[]).includes(stored ?? "")
  ? (stored as Locale)
  : (LOCALES as readonly string[]).includes(browser)
    ? (browser as Locale)
    : "en";

void i18n.use(initReactI18next).init({
  resources,
  lng: initial,
  fallbackLng: "en",
  ns: NAMESPACES,
  defaultNS: "common",
  interpolation: { escapeValue: false },
  returnNull: false,
});

export function applyDocumentLocale(lng: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lng;
  document.documentElement.dir = isRtl(lng) ? "rtl" : "ltr";
}
applyDocumentLocale(initial);
i18n.on("languageChanged", (lng) => {
  applyDocumentLocale(lng);
  safeStorage.set("pw.locale", lng);
});

/** Full BCP-47 tag for Intl formatting; Kuwait is an explicit target for Arabic. */
export function intlLocale(lng: string = i18n.language): string {
  return lng === "ar" ? "ar-KW" : lng === "tr" ? "tr-TR" : "en-GB";
}

/** Week start (0 = Sunday … 6 = Saturday) and weekend days from locale (ar-KW → Saturday start, Fri–Sat weekend). */
export function weekInfo(lng: string = i18n.language): { firstDay: number; weekend: number[] } {
  if (lng === "ar") return { firstDay: 6, weekend: [5, 6] };
  if (lng === "tr") return { firstDay: 1, weekend: [6, 0] };
  return { firstDay: 1, weekend: [6, 0] };
}

export default i18n;
