import {
  BillboardCollection,
  Cartesian3,
  Color,
  DistanceDisplayCondition,
  HorizontalOrigin,
  ColorGeometryInstanceAttribute,
  GeometryInstance,
  PerInstanceColorAppearance,
  Primitive,
  SimplePolylineGeometry,
  VerticalOrigin,
  type Billboard,
  type Scene,
} from "cesium";
import { token } from "../../matches/theme.ts";

/** Compact Natural Earth admin-0 1:50m layer (`public/geo/countries-50m.json`, built by scripts/build-countries.ts). */
export type Country = {
  iso2: string;
  en: string;
  tr: string;
  ar: string;
  lx: number;
  ly: number;
  minLabel: number;
  rings: number[][];
};

/** Demo markets: always labelled from far away (Kuwait is an explicit target locale). */
export const DEMO_COUNTRIES = new Set(["KW", "TR", "GB", "QA", "BH", "SA", "AE", "ES", "IT", "DE", "FR"]);

/** Max camera distance (m) at which a country label is shown: Natural Earth MIN_LABEL (web zoom) → height. */
export function labelMaxHeight(c: Pick<Country, "iso2" | "minLabel">): number {
  if (DEMO_COUNTRIES.has(c.iso2)) return 22_000_000;
  return Math.min(22_000_000, 60_000_000 / 2 ** Math.max(0, c.minLabel - 1));
}

export function countryName(c: Pick<Country, "en" | "tr" | "ar">, locale: string): string {
  return locale === "ar" ? c.ar : locale === "tr" ? c.tr : c.en;
}

// theme-aware (read from the CSS tokens when a layer is created; the globe is re-created on theme change)
let LINE = Color.GRAY;
let LINE_SELECTED = Color.GREEN;
let LABEL = Color.GRAY;
let LABEL_ACTIVE = Color.BLACK;
let LABEL_SELECTED = Color.GREEN;
function readColors() {
  const c = (n: string, f: string) => Color.fromCssColorString(token(n, f));
  LINE = c("line-strong", "#8E877A").withAlpha(0.6);
  LINE_SELECTED = c("brand", "#0F5B3A");
  LABEL = c("ink-muted", "#5D6166").withAlpha(0.85);
  LABEL_ACTIVE = c("ink", "#16181A");
  LABEL_SELECTED = c("brand", "#0F5B3A");
}

const fontFor = (locale: string) =>
  `500 28px "Readex Pro", ${locale === "ar" ? '"Noto Sans Arabic", ' : ""}sans-serif`;

/**
 * Label text drawn once into a canvas (white, tinted per billboard). Cesium's LabelCollection renders glyph by glyph,
 * which breaks Arabic shaping and RTL order; the browser's canvas text shaping handles both.
 */
export function textImage(text: string, locale: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  ctx.font = fontFor(locale);
  const w = Math.ceil(ctx.measureText(text).width) + 8;
  c.width = Math.max(8, w);
  c.height = 40;
  const g = c.getContext("2d")!;
  g.font = fontFor(locale);
  g.direction = locale === "ar" ? "rtl" : "ltr";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#ffffff";
  g.fillText(text, c.width / 2, 20);
  return c;
}

let cache: Promise<Country[]> | null = null;
export function loadCountries(): Promise<Country[]> {
  cache ??= fetch("/geo/countries-50m.json")
    .then((r) => (r.ok ? (r.json() as Promise<{ countries: Country[] }>) : { countries: [] }))
    .then((j) => j.countries)
    .catch(() => {
      cache = null;
      return [];
    });
  return cache;
}

/** 1 px border geometry for a set of rings, batched into a single draw call. */
function bordersPrimitive(rings: number[][], color: Color): Primitive {
  return new Primitive({
    geometryInstances: rings.map(
      (r) =>
        new GeometryInstance({
          geometry: new SimplePolylineGeometry({ positions: Cartesian3.fromDegreesArray(r) }),
          attributes: { color: ColorGeometryInstanceAttribute.fromColor(color) },
        }),
    ),
    appearance: new PerInstanceColorAppearance({ flat: true, translucent: color.alpha < 1 }),
    asynchronous: true,
    allowPicking: false,
  });
}

/**
 * Hairline borders (all rings in one batched Primitive + a small Primitive for the selected country) and localized
 * labels (canvas-text billboards, pickable as `country:{iso2}`).
 */
export class CountryLayer {
  private borders: Primitive | null = null;
  private selectedBorders: Primitive | null = null;
  private labels: BillboardCollection;
  private byIso = new Map<string, { c: Country; label: Billboard }>();
  private locale = "en";
  private selected: string | null = null;
  private active = new Set<string>();
  private destroyed = false;
  countries: Country[] = [];

  constructor(private scene: Scene) {
    readColors();
    this.labels = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection;
  }

  async load(locale: string): Promise<void> {
    const list = await loadCountries();
    try {
      await document.fonts.load(fontFor(locale));
    } catch {
      /* fall back to the system font */
    }
    if (this.destroyed) return;
    this.locale = locale;
    this.countries = list;
    this.borders = this.scene.primitives.add(
      bordersPrimitive(
        list.flatMap((c) => c.rings),
        LINE,
      ),
    ) as Primitive;
    for (const c of list) {
      const label = this.labels.add({
        id: `country:${c.iso2 || c.en}`,
        position: Cartesian3.fromDegrees(c.lx, c.ly, 5_000),
        image: textImage(countryName(c, locale), locale),
        color: LABEL,
        horizontalOrigin: HorizontalOrigin.CENTER,
        verticalOrigin: VerticalOrigin.CENTER,
        distanceDisplayCondition: new DistanceDisplayCondition(0, labelMaxHeight(c)),
        scale: 0.52, // drawn at 2x and scaled down -> crisp text
      });
      this.byIso.set(c.iso2 || c.en, { c, label });
    }
    this.restyle();
    this.scene.requestRender();
  }

  async setLocale(locale: string): Promise<void> {
    if (locale === this.locale || !this.byIso.size) return;
    this.locale = locale;
    try {
      await document.fonts.load(fontFor(locale));
    } catch {
      /* ignore */
    }
    if (this.destroyed || locale !== this.locale) return;
    for (const [iso, { c, label }] of this.byIso)
      label.setImage(`${iso}:${locale}`, textImage(countryName(c, locale), locale));
    this.scene.requestRender();
  }

  /** Countries with fixtures get brighter labels; zero-match countries stay faint but visible. */
  setActive(isos: Set<string>): void {
    this.active = isos;
    this.restyle();
  }

  select(iso: string | null): void {
    if (iso === this.selected) return;
    this.selected = iso;
    if (this.selectedBorders) this.scene.primitives.remove(this.selectedBorders);
    this.selectedBorders = null;
    const c = iso ? this.byIso.get(iso)?.c : undefined;
    if (c)
      this.selectedBorders = this.scene.primitives.add(bordersPrimitive(c.rings, LINE_SELECTED)) as Primitive;
    this.restyle();
  }

  get(iso: string): Country | undefined {
    return this.byIso.get(iso)?.c;
  }

  private restyle() {
    for (const [iso, { label }] of this.byIso) {
      const sel = iso === this.selected;
      label.color = sel ? LABEL_SELECTED : this.active.has(iso) ? LABEL_ACTIVE : LABEL;
    }
    this.scene.requestRender();
  }

  destroy(): void {
    this.destroyed = true;
  }
}
