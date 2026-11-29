// sim contracts — owned by the sim workstream (PLAN §7.3, §8.4, §9).
import { z } from "zod";

export const SimProvider = z.enum(["skillcorner", "metrica", "pff", "statsbomb"]);
export type SimProvider = z.infer<typeof SimProvider>;
export const SimMomentKind = z.enum(["goal", "shot", "chance", "highlight", "freeze_frame"]);
export type SimMomentKind = z.infer<typeof SimMomentKind>;
export const SimClipStatus = z.enum(["queued", "processing", "ready", "failed"]);
export type SimClipStatus = z.infer<typeof SimClipStatus>;
export const SimTeamSide = z.enum(["home", "away", "none"]);
export type SimTeamSide = z.infer<typeof SimTeamSide>;

export type SimSource = {
  id: string;
  provider: SimProvider;
  providerMatchId: string;
  title: string;
  homeName: string;
  awayName: string;
  matchDate: string | null;
  fps: number;
  hasEvents: boolean;
  licenseNote: string;
  fixtureId: string | null;
  momentCount: number;
};

export type SimClipRef = { id: string; status: SimClipStatus };

export type SimMoment = {
  id: string;
  sourceId: string;
  provider: SimProvider;
  sourceTitle: string;
  kind: SimMomentKind;
  period: number;
  tStartMs: number;
  tEndMs: number;
  label: string;
  teamSide: SimTeamSide;
  sort: number;
  clip: SimClipRef | null;
};

export const SimSourcesQuery = z.object({ provider: SimProvider.optional() });
export const SimMomentsQuery = z.object({
  provider: SimProvider.optional(),
  kind: SimMomentKind.optional(),
  sourceId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export type SimBuildResponse = { clipId: string; status: SimClipStatus };
export type SimClipResponse = {
  id: string;
  momentId: string;
  status: SimClipStatus;
  url: string | null;
  error: string | null;
  fps: number;
  frameCount: number | null;
};

/** Payload of `sim.clip.updated` envelopes on `ev:sim` and `rt:user:{requester}`. */
export type SimClipUpdatedPayload = { clipId: string; momentId: string; status: SimClipStatus };

/** BullMQ job payload on queue `sim`. */
export type SimJob = { momentId: string };

// ── clip.json.gz (PLAN §9.2) ────────────────────────────────────────────────
export type ClipEntity = { k: "ball" } | { k: "p"; side: "home" | "away"; num?: number; name?: string };
export type ClipMarker = { f: number; type: string; label: string; num?: number };
export type ClipDocument = {
  v: 1;
  fps: number;
  pitch: { l: number; w: number };
  provider: string;
  attribution: string;
  teams: { home: { name: string; color: string }; away: { name: string; color: string } };
  entities: ClipEntity[];
  /** base64 Int16Array (little-endian): frameCount × entities × 2, decimetres, -32768 = missing. */
  frames: string;
  markers: ClipMarker[];
  frameCount?: number;
  freeze?: boolean;
  kind?: SimMomentKind;
  label?: string;
  title?: string;
  period?: number;
  t0Ms?: number;
  /** StatsBomb 360 only: camera-visible polygon in clip metres. */
  visibleArea?: [number, number][];
  /** StatsBomb 360 only: shot from → end location in clip metres. */
  shot?: { from: [number, number]; to: [number, number]; outcome?: string | null; xg?: number | null };
};
