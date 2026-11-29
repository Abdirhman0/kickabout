/**
 * Procedural stadium generator (PLAN §11.3) — build-time, deterministic (no randomness).
 * three.js geometry → GLTFExporter (binary) → apps/web/public/stadiums/proc-{S,M,L,XL}.glb
 *
 *   S  (< 15k)  : 1 tier, 4 floodlight masts
 *   M  (15–40k) : 2 tiers, 4 floodlight masts
 *   L  (40–70k) : 2 tiers, roof ring
 *   XL (> 70k)  : 3 tiers, roof ring
 *
 * Geometry is in metres, Y-up (glTF convention), origin at the centre spot.
 * Materials are named so the runtime can recognise them: "turf-a", "turf-b", "line", "concrete", "seats", "roof", "mast".
 * Run: `pnpm --filter @pw/web gen:stadiums` (also part of `dev` and `build`). Output is git-ignored.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

export type StadiumSize = "S" | "M" | "L" | "XL";
export const SIZES: StadiumSize[] = ["S", "M", "L", "XL"];

type Spec = {
  tiers: number;
  tierDepth: number;
  tierRise: number;
  gap: number;
  roof: boolean;
  masts: boolean;
};
export const SPECS: Record<StadiumSize, Spec> = {
  S: { tiers: 1, tierDepth: 12, tierRise: 6, gap: 6, roof: false, masts: true },
  M: { tiers: 2, tierDepth: 14, tierRise: 8, gap: 7, roof: false, masts: true },
  L: { tiers: 2, tierDepth: 18, tierRise: 10, gap: 8, roof: true, masts: false },
  XL: { tiers: 3, tierDepth: 18, tierRise: 11, gap: 9, roof: true, masts: false },
};

/** Capacity → size bucket (§11.3). */
export function sizeForCapacity(capacity: number | null | undefined): StadiumSize {
  const c = capacity ?? 0;
  if (c < 15_000) return "S";
  if (c < 40_000) return "M";
  if (c <= 70_000) return "L";
  return "XL";
}

const PITCH_L = 105;
const PITCH_W = 68;

function mat(name: string, color: number, roughness = 0.9, metalness = 0): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  m.name = name;
  return m;
}

/** Stand cross-section (in the local y/z plane): a sloped wedge per tier, stepped outward and upward. */
function standShape(spec: Spec): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  let d = 0;
  let h = 1.5;
  s.lineTo(0, h);
  for (let i = 0; i < spec.tiers; i++) {
    d += spec.tierDepth;
    h += spec.tierRise;
    s.lineTo(d, h);
    if (i < spec.tiers - 1) {
      h += 2; // concourse step between tiers
      s.lineTo(d, h);
    }
  }
  s.lineTo(d, 0);
  s.lineTo(0, 0);
  return s;
}

function buildStadium(size: StadiumSize): THREE.Scene {
  const spec = SPECS[size];
  const scene = new THREE.Scene();
  scene.name = `proc-${size}`;
  const turfA = mat("turf-a", 0x2fbf71);
  const turfB = mat("turf-b", 0x1f7a4a);
  const line = mat("line", 0xeef2ec);
  const concrete = mat("concrete", 0x8a8f88);
  const seats = mat("seats", 0x3a4a3e);
  const roof = mat("roof", 0xc9cdc6, 0.6, 0.2);
  const mast = mat("mast", 0x6e7a70, 0.5, 0.6);

  // Pitch: 12 mown stripes across the length (turf texture stripes without bitmaps), + surround
  const surround = new THREE.Mesh(
    new THREE.BoxGeometry(PITCH_L + 2 * spec.gap, 0.2, PITCH_W + 2 * spec.gap),
    turfB,
  );
  surround.position.set(0, -0.1, 0);
  surround.name = "surround";
  scene.add(surround);
  const stripes = 12;
  const sw = PITCH_L / stripes;
  for (let i = 0; i < stripes; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.05, PITCH_W), i % 2 ? turfB : turfA);
    m.position.set(-PITCH_L / 2 + sw * (i + 0.5), 0.025, 0);
    m.name = `stripe-${i}`;
    scene.add(m);
  }
  // Chalk markings: touchlines, goal lines, halfway line
  const lw = 0.12;
  const lines: [number, number, number, number][] = [
    [0, -PITCH_W / 2, PITCH_L, lw],
    [0, PITCH_W / 2, PITCH_L, lw],
    [-PITCH_L / 2, 0, lw, PITCH_W],
    [PITCH_L / 2, 0, lw, PITCH_W],
    [0, 0, lw, PITCH_W],
    [-PITCH_L / 2 + 8.25, 0, lw, 40.3],
    [PITCH_L / 2 - 8.25, 0, lw, 40.3],
  ];
  lines.forEach(([x, z, w, d], i) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), line);
    m.position.set(x, 0.06, z);
    m.name = `line-${i}`;
    scene.add(m);
  });

  // Four stands as extruded trapezoids (long sides along the touchlines, short sides behind the goals)
  const shape = standShape(spec);
  const depth = spec.tiers * spec.tierDepth;
  const halfL = PITCH_L / 2 + spec.gap;
  const halfW = PITCH_W / 2 + spec.gap;
  const sides = [
    { name: "stand-n", len: 2 * halfL, rot: 0, pos: [0, -halfW] },
    { name: "stand-s", len: 2 * halfL, rot: Math.PI, pos: [0, halfW] },
    { name: "stand-w", len: 2 * halfW, rot: Math.PI / 2, pos: [-halfL, 0] },
    { name: "stand-e", len: 2 * halfW, rot: -Math.PI / 2, pos: [halfL, 0] },
  ] as const;
  for (const s of sides) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: s.len, bevelEnabled: false, steps: 1 });
    // shape lies in x(=outward depth)/y(=height); extrude along z → rotate so extrusion runs along the side
    g.translate(0, 0, -s.len / 2);
    g.rotateY(Math.PI / 2); // extrusion along x, depth along -z
    const group = new THREE.Group();
    group.name = s.name;
    const body = new THREE.Mesh(g, concrete);
    body.name = `${s.name}-body`;
    group.add(body);
    // seat decks: thin sloped slabs on top of each tier (team colour accent target)
    let h = 1.5;
    let d0 = 0;
    for (let t = 0; t < spec.tiers; t++) {
      const slope = Math.atan2(spec.tierRise, spec.tierDepth);
      const hyp = Math.hypot(spec.tierRise, spec.tierDepth);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(s.len - 2, 0.4, hyp), seats);
      deck.name = `${s.name}-seats-${t}`;
      deck.position.set(0, h + spec.tierRise / 2 + 0.25, -(d0 + spec.tierDepth / 2));
      deck.rotation.x = slope;
      group.add(deck);
      d0 += spec.tierDepth;
      h += spec.tierRise + 2;
    }
    group.rotation.y = s.rot;
    group.position.set(s.pos[0], 0, s.pos[1]);
    scene.add(group);
  }
  // Corner fillers so the bowl reads as closed from above
  const cornerH = 1.5 + spec.tiers * spec.tierRise * 0.6;
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(depth, cornerH, depth), concrete);
    c.position.set(sx * (halfL + depth / 2), cornerH / 2, sz * (halfW + depth / 2));
    c.name = `corner-${sx}-${sz}`;
    scene.add(c);
  }

  const topH = 1.5 + spec.tiers * spec.tierRise + (spec.tiers - 1) * 2;
  if (spec.roof) {
    // Roof ring: four cantilevered slabs over the stands, slightly overhanging the pitch side
    const roofY = topH + 6;
    const over = 6;
    const span = depth + over;
    const cx = halfL + depth / 2 - over / 2;
    const cz = halfW + depth / 2 - over / 2;
    const slabs: [string, number, number, number, number][] = [
      ["roof-n", 0, -cz, 2 * (halfL + depth), span],
      ["roof-s", 0, cz, 2 * (halfL + depth), span],
      ["roof-w", -cx, 0, span, 2 * halfW],
      ["roof-e", cx, 0, span, 2 * halfW],
    ];
    for (const [n, x, z, w, d] of slabs) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.8, d), roof);
      m.position.set(x, roofY, z);
      m.name = n;
      scene.add(m);
    }
    // support columns at the back edge
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, roofY, 12), mast);
      col.position.set(sx * (halfL + depth), roofY / 2, sz * (halfW + depth));
      col.name = `roof-col-${sx}-${sz}`;
      scene.add(col);
    }
  }
  if (spec.masts) {
    // Four floodlight masts at the corners
    const mh = topH + 22;
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const g = new THREE.Group();
      g.name = `mast-${sx}-${sz}`;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, mh, 10), mast);
      pole.position.y = mh / 2;
      g.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 1), line);
      head.position.y = mh + 1;
      head.rotation.y = Math.atan2(sx, sz);
      g.add(head);
      g.position.set(sx * (halfL + depth * 0.7), 0, sz * (halfW + depth * 0.7));
      scene.add(g);
    }
  }
  return scene;
}

/** Minimal FileReader for Node (GLTFExporter uses it to read the binary Blob). */
function ensureFileReader(): void {
  const g = globalThis as unknown as { FileReader?: unknown };
  if (g.FileReader) return;
  class NodeFileReader {
    result: ArrayBuffer | string | null = null;
    onload: ((e: unknown) => void) | null = null;
    onloadend: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) {
      void blob.arrayBuffer().then(
        (b) => {
          this.result = b;
          this.onload?.({ target: this });
          this.onloadend?.({ target: this });
        },
        (e: unknown) => this.onerror?.(e),
      );
    }
    readAsDataURL(blob: Blob) {
      void blob.arrayBuffer().then(
        (b) => {
          this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(b).toString("base64")}`;
          this.onload?.({ target: this });
          this.onloadend?.({ target: this });
        },
        (e: unknown) => this.onerror?.(e),
      );
    }
  }
  g.FileReader = NodeFileReader;
}

export async function exportStadium(size: StadiumSize): Promise<Buffer> {
  ensureFileReader();
  const scene = buildStadium(size);
  scene.updateMatrixWorld(true);
  const out = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true });
  if (!(out instanceof ArrayBuffer)) throw new Error("expected binary glTF");
  return Buffer.from(out);
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = join(here, "..", "public", "stadiums");
  mkdirSync(outDir, { recursive: true });
  for (const s of SIZES) {
    const buf = await exportStadium(s);
    writeFileSync(join(outDir, `proc-${s}.glb`), buf);
    console.log(`gen-stadiums: proc-${s}.glb ${(buf.length / 1024).toFixed(1)} KB`);
  }
}

if (/gen-stadiums\.ts$/.test(process.argv[1] ?? "")) void main();
