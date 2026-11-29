// Translation resources. Each feature owns a namespace file per locale under locales/{lng}/{ns}.json.
// English (the fallback) is bundled eagerly; tr/ar are split into lazy chunks and loaded on demand (`loadLocale`),
// so the initial bundle carries one locale instead of three.
const enModules = import.meta.glob("../locales/en/*.json", { eager: true, import: "default" }) as Record<string, Record<string, unknown>>;
const lazyModules = import.meta.glob(["../locales/*/*.json", "!../locales/en/*.json"], { import: "default" }) as Record<
  string,
  () => Promise<Record<string, unknown>>
>;

export const LOCALES = ["en", "tr", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const RTL_LOCALES: readonly Locale[] = ["ar"];
export const isRtl = (l: string): boolean => (RTL_LOCALES as readonly string[]).includes(l);

export type Resources = Record<Locale, Record<string, Record<string, unknown>>>;
type Bundle = Record<string, Record<string, unknown>>;

const nsOf = (path: string) => /locales\/(\w+)\/(\w+)\.json$/.exec(path);

/** Namespaces → dictionaries for one locale from a {path: dict} module map. */
export function bundleFor(lng: Locale, mods: Record<string, Record<string, unknown>>): Bundle {
  const out: Bundle = {};
  for (const [path, value] of Object.entries(mods)) {
    const m = nsOf(path);
    if (m && m[1] === lng) out[m[2]!] = value;
  }
  return out;
}

/** English resources (always available synchronously). */
export const enResources: Bundle = bundleFor("en", enModules);
export const NAMESPACES = Object.keys(enResources);

const loaded = new Map<Locale, Promise<Bundle>>([["en", Promise.resolve(enResources)]]);

/** Loads (once) every namespace of a locale. */
export function loadLocale(lng: Locale): Promise<Bundle> {
  let p = loaded.get(lng);
  if (!p) {
    p = Promise.all(
      Object.entries(lazyModules)
        .filter(([path]) => nsOf(path)?.[1] === lng)
        .map(async ([path, load]) => [nsOf(path)![2]!, await load()] as const),
    ).then((pairs) => Object.fromEntries(pairs));
    loaded.set(lng, p);
  }
  return p;
}
