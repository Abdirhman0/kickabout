/**
 * Pure clip decoding + sampling (no DOM). clip.json.gz format: docs/PLAN.md §9.2,
 * type `ClipDocument` in @pw/contracts.
 */
import type { ClipDocument, ClipEntity } from "@pw/contracts";

export const MISSING = -32768;

export type DecodedClip = {
  doc: ClipDocument;
  fps: number;
  frameCount: number;
  entityCount: number;
  /** frameCount × entityCount × 2, metres (x right, y up, origin centre), NaN = missing. */
  positions: Float32Array;
  entities: ClipEntity[];
  freeze: boolean;
  durationS: number;
};

function base64ToBytes(b64: string): Uint8Array {
  if (typeof atob === "function") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, "base64"));
}

/** base64 little-endian Int16 decimetres → Float32 metres (NaN for -32768). */
export function decodeFrames(b64: string): Float32Array {
  const bytes = base64ToBytes(b64);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.byteLength >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = view.getInt16(i * 2, true);
    out[i] = v === MISSING ? Number.NaN : v / 10;
  }
  return out;
}

/** Inverse of decodeFrames (used by tests and fixtures). */
export function encodeFrames(metres: ArrayLike<number>): string {
  const buf = new ArrayBuffer(metres.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < metres.length; i++) {
    const m = metres[i]!;
    const v = Number.isFinite(m) ? Math.max(-32767, Math.min(32767, Math.round(m * 10))) : MISSING;
    view.setInt16(i * 2, v, true);
  }
  const bytes = new Uint8Array(buf);
  if (typeof btoa === "function") {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
    return btoa(s);
  }
  return Buffer.from(bytes).toString("base64");
}

export function decodeClip(doc: ClipDocument): DecodedClip {
  if (doc.v !== 1) throw new Error(`unsupported clip version ${String(doc.v)}`);
  const entityCount = doc.entities.length;
  const positions = decodeFrames(doc.frames);
  if (entityCount === 0 || positions.length % (entityCount * 2) !== 0)
    throw new Error("frames do not match entities");
  const frameCount = positions.length / (entityCount * 2);
  const fps = doc.fps > 0 ? doc.fps : 25;
  return {
    doc,
    fps,
    frameCount,
    entityCount,
    positions,
    entities: doc.entities,
    freeze: Boolean(doc.freeze) || frameCount === 1,
    durationS: Math.max(0, frameCount - 1) / fps,
  };
}

const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;

async function gunzip(bytes: Uint8Array): Promise<string> {
  const ds = new DecompressionStream("gzip");
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(ds);
  return new Response(stream).text();
}

/** Parse raw bytes (gzip or plain JSON — browsers usually inflate `Content-Encoding: gzip` already). */
export async function parseClipBytes(bytes: Uint8Array): Promise<DecodedClip> {
  const text = isGzip(bytes) ? await gunzip(bytes) : new TextDecoder().decode(bytes);
  return decodeClip(JSON.parse(text) as ClipDocument);
}

export async function fetchClip(url: string, init?: RequestInit): Promise<DecodedClip> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`clip HTTP ${res.status}`);
  return parseClipBytes(new Uint8Array(await res.arrayBuffer()));
}

/**
 * Interpolated positions at fractional frame `t` into `out` (entityCount × 2).
 * When one bracketing sample is missing the other one is used; both missing → NaN.
 */
export function sampleAt(
  clip: DecodedClip,
  t: number,
  out: Float32Array = new Float32Array(clip.entityCount * 2),
): Float32Array {
  const last = clip.frameCount - 1;
  const tc = Math.max(0, Math.min(last, t));
  const f0 = Math.floor(tc);
  const f1 = Math.min(last, f0 + 1);
  const w = tc - f0;
  const stride = clip.entityCount * 2;
  const p = clip.positions;
  const b0 = f0 * stride;
  const b1 = f1 * stride;
  for (let i = 0; i < stride; i += 2) {
    const ax = p[b0 + i]!;
    const ay = p[b0 + i + 1]!;
    const bx = p[b1 + i]!;
    const by = p[b1 + i + 1]!;
    const aOk = Number.isFinite(ax);
    const bOk = Number.isFinite(bx);
    if (aOk && bOk) {
      out[i] = ax + (bx - ax) * w;
      out[i + 1] = ay + (by - ay) * w;
    } else if (aOk && w < 0.5) {
      out[i] = ax;
      out[i + 1] = ay;
    } else if (bOk && w >= 0.5) {
      out[i] = bx;
      out[i + 1] = by;
    } else {
      out[i] = Number.NaN;
      out[i + 1] = Number.NaN;
    }
  }
  return out;
}

/** Clip time label m:ss (Latin digits). */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Relative luminance check → readable number colour on a team disc. */
export function textOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#EEF2EC";
  const n = Number.parseInt(m[1]!, 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 150 ? "#0A0D0B" : "#EEF2EC";
}

// ── pitch geometry (IFAB, metres) ───────────────────────────────────────────
export const PITCH = {
  length: 105,
  width: 68,
  penaltyAreaDepth: 16.5,
  penaltyAreaWidth: 40.32,
  goalAreaDepth: 5.5,
  goalAreaWidth: 18.32,
  penaltySpot: 11,
  circleRadius: 9.15,
  cornerRadius: 1,
  goalWidth: 7.32,
  goalDepth: 1.5,
} as const;

export type PitchTransform = {
  scale: number;
  ox: number;
  oy: number;
  toPx: (x: number, y: number) => [number, number];
};

/** Fit a 105 × 68 pitch (+ margin metres) into w × h CSS px; y up in metres → y down on canvas. */
export function fitPitch(w: number, h: number, marginM = 3): PitchTransform {
  const L = PITCH.length + marginM * 2;
  const W = PITCH.width + marginM * 2;
  const scale = Math.min(w / L, h / W);
  const ox = w / 2;
  const oy = h / 2;
  return { scale, ox, oy, toPx: (x, y) => [ox + x * scale, oy - y * scale] };
}
