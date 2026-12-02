// Node-side loader (servers/workers): reads locales/*/*.json from disk.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const LOCALES = ["en", "tr", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
type Dict = Record<string, unknown>;

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "locales");

export function loadResources(): Record<Locale, Record<string, Dict>> {
  const out = { en: {}, tr: {}, ar: {} } as Record<Locale, Record<string, Dict>>;
  for (const lng of LOCALES) {
    for (const f of readdirSync(join(dir, lng))) {
      if (!f.endsWith(".json")) continue;
      out[lng][f.replace(/\.json$/, "")] = JSON.parse(readFileSync(join(dir, lng, f), "utf8")) as Dict;
    }
  }
  return out;
}

let cache: ReturnType<typeof loadResources> | null = null;

/** Minimal server-side translator: translate("notify:goalTitle", "ar", {home: "X"}). */
export function translate(key: string, locale: string, vars: Record<string, string | number> = {}): string {
  cache ??= loadResources();
  const res = cache;
  const lng = (LOCALES as readonly string[]).includes(locale) ? (locale as Locale) : "en";
  const idx = key.indexOf(":");
  const ns = idx >= 0 ? key.slice(0, idx) : "common";
  const path = idx >= 0 ? key.slice(idx + 1) : key;
  const at = (l: Locale, p: string): string | undefined => {
    let cur: unknown = res[l][ns];
    for (const part of p.split(".")) cur = (cur as Dict | undefined)?.[part];
    return typeof cur === "string" ? cur : undefined;
  };
  // i18next-style plurals: `key_one` / `key_other` (+ `_zero/_two/_few/_many` for Arabic) when vars.count is a number
  const lookup = (l: Locale): string | undefined =>
    at(l, path) ?? (typeof vars.count === "number" ? at(l, `${path}_${new Intl.PluralRules(l).select(vars.count)}`) ?? at(l, `${path}_other`) : undefined);
  const raw = lookup(lng) ?? lookup("en") ?? key;
  return raw.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(vars[k] ?? ""));
}
