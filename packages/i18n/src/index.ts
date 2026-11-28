// Translation resources. Each feature owns a namespace file per locale under locales/{lng}/{ns}.json.
const modules = import.meta.glob("../locales/*/*.json", { eager: true, import: "default" }) as Record<
  string,
  Record<string, unknown>
>;

export const LOCALES = ["en", "tr", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const RTL_LOCALES: readonly Locale[] = ["ar"];
export const isRtl = (l: string): boolean => (RTL_LOCALES as readonly string[]).includes(l);

export type Resources = Record<Locale, Record<string, Record<string, unknown>>>;

export function buildResources(mods: Record<string, Record<string, unknown>> = modules): Resources {
  const out: Resources = { en: {}, tr: {}, ar: {} };
  for (const [path, value] of Object.entries(mods)) {
    const m = /locales\/(\w+)\/(\w+)\.json$/.exec(path);
    if (!m) continue;
    const lng = m[1] as Locale;
    const ns = m[2]!;
    if (out[lng]) out[lng][ns] = value;
  }
  return out;
}

export const resources: Resources = buildResources();
export const NAMESPACES = Object.keys(resources.en);
