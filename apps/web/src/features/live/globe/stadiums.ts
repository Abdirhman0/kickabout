import {
  Cartesian3,
  Color,
  ColorBlendMode,
  HeadingPitchRoll,
  Math as CMath,
  Model,
  Transforms,
  type Scene,
} from "cesium";
import manifest from "../../../../../../assets/stadiums/manifest.json";

/** Real-model manifest (`assets/stadiums/manifest.json`, license per model). Empty list → procedural models only. */
type ManifestEntry = { key: string; url: string; license: string; attribution?: string };
const MODELS: ManifestEntry[] = (manifest as { models: ManifestEntry[] }).models ?? [];

export type StadiumSize = "S" | "M" | "L" | "XL";
export function sizeForCapacity(capacity: number | null | undefined): StadiumSize {
  const c = capacity ?? 0;
  if (c < 15_000) return "S";
  if (c < 40_000) return "M";
  if (c <= 70_000) return "L";
  return "XL";
}

export function modelUrlFor(
  modelKey: string | null,
  capacity: number | null,
): { url: string; real: ManifestEntry | null } {
  const real = modelKey ? (MODELS.find((m) => m.key === modelKey) ?? null) : null;
  return real
    ? { url: real.url, real }
    : { url: `/stadiums/proc-${sizeForCapacity(capacity)}.glb`, real: null };
}

export const MAX_MODELS = 3;

export type StadiumRequest = {
  fixtureId: string;
  lat: number;
  lng: number;
  modelKey: string | null;
  capacity: number | null;
  color: string | null;
};

/**
 * Lazy stadium models at venues (< 20 km, geo_precision = venue): at most MAX_MODELS live in memory (LRU eviction →
 * `scene.primitives.remove`, which destroys the model). Procedural models get a faint team-colour tint (seat accent
 * approximation, see DECISIONS).
 */
export class StadiumManager {
  private models = new Map<string, { model: Model | null; used: number; pending: boolean }>();
  private disposed = false;
  constructor(private scene: Scene) {}

  get count(): number {
    return [...this.models.values()].filter((m) => m.model).length;
  }

  /** true while a model is still loading (request-render mode needs frames to finish loading). */
  get busy(): boolean {
    return [...this.models.values()].some((m) => m.pending || (m.model && !m.model.ready));
  }

  show(reqs: StadiumRequest[]): void {
    const now = performance.now();
    const want = new Set(reqs.slice(0, MAX_MODELS).map((r) => r.fixtureId));
    for (const [id, m] of this.models) if (m.model) m.model.show = want.has(id);
    for (const r of reqs.slice(0, MAX_MODELS)) {
      const cur = this.models.get(r.fixtureId);
      if (cur) {
        cur.used = now;
        continue;
      }
      this.evict(MAX_MODELS - 1);
      const slot = { model: null as Model | null, used: now, pending: true };
      this.models.set(r.fixtureId, slot);
      const { url, real } = modelUrlFor(r.modelKey, r.capacity);
      const origin = Cartesian3.fromDegrees(r.lng, r.lat, 0);
      const modelMatrix = Transforms.headingPitchRollToFixedFrame(
        origin,
        new HeadingPitchRoll(CMath.toRadians(0), 0, 0),
      );
      void Model.fromGltfAsync({
        url,
        modelMatrix,
        minimumPixelSize: 0,
        ...(real || !r.color
          ? {}
          : {
              color: Color.fromCssColorString(r.color),
              colorBlendMode: ColorBlendMode.MIX,
              colorBlendAmount: 0.15,
            }),
      })
        .then((model) => {
          if (this.disposed || this.models.get(r.fixtureId) !== slot) {
            model.destroy();
            return;
          }
          slot.model = model;
          slot.pending = false;
          this.scene.primitives.add(model);
          this.scene.requestRender();
        })
        .catch(() => this.models.delete(r.fixtureId));
    }
  }

  hideAll(): void {
    for (const m of this.models.values()) if (m.model) m.model.show = false;
  }

  /** Keep at most `keep` models (least recently used are removed). */
  private evict(keep: number): void {
    const entries = [...this.models.entries()].sort((a, b) => a[1].used - b[1].used);
    while (entries.length > keep) {
      const [id, m] = entries.shift()!;
      if (m.model) this.scene.primitives.remove(m.model);
      this.models.delete(id);
    }
  }

  destroy(): void {
    this.disposed = true;
    this.evict(0);
  }
}
