// Extras tray modules (PLAN_V2 §5). Schemas + DTOs + the pure logic the web app and the games split share.
import { z } from "zod";

const isoDateTime = z.string().datetime({ offset: true });
const uuid = z.string().uuid();
const lat = z.coerce.number().min(-90).max(90);
const lng = z.coerce.number().min(-180).max(180);

// ── Module list + tray layout ──────────────────────────────────────────────
export const EXTRAS_MODULES = ["fairTeams", "weather", "prayerTimes", "costSplitter", "bestDayPoll", "whoBrings"] as const;
export const ModuleId = z.enum(EXTRAS_MODULES);
export type ModuleId = z.infer<typeof ModuleId>;

export const EXTRAS_SURFACES = ["playHome", "gamePage"] as const;
export type ExtrasSurface = (typeof EXTRAS_SURFACES)[number];

/** Which modules may be dropped on which surface (game-bound modules need a game). */
export const SURFACE_MODULES: Record<ExtrasSurface, readonly ModuleId[]> = {
  playHome: ["weather", "prayerTimes", "bestDayPoll", "fairTeams"],
  gamePage: EXTRAS_MODULES,
};

export const DEFAULT_EXTRAS_LAYOUT: ExtrasLayout = {
  surfaces: { playHome: ["weather", "prayerTimes"], gamePage: ["fairTeams", "weather", "costSplitter", "whoBrings"] },
};

const surfaceList = (s: ExtrasSurface) =>
  z
    .array(ModuleId)
    .max(SURFACE_MODULES[s].length)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Duplicate module" })
    .refine((ids) => ids.every((id) => SURFACE_MODULES[s].includes(id)), { message: `Module not allowed on ${s}` });

export const ExtrasLayout = z.object({
  surfaces: z.object({ playHome: surfaceList("playHome"), gamePage: surfaceList("gamePage") }),
});
export type ExtrasLayout = z.infer<typeof ExtrasLayout>;
export type ExtrasLayoutDTO = ExtrasLayout & { isDefault: boolean; updatedAt: string | null };

// ── 1. Fair teams ───────────────────────────────────────────────────────────
export const FAIR_POSITIONS = ["GK", "DF", "MF", "FW", "ANY"] as const;
export const FairPosition = z.enum(FAIR_POSITIONS);
export type FairPosition = z.infer<typeof FairPosition>;

/** Bib pairs that read well against each other (i18n: extras:bib.<colour>). */
export const BIB_PAIRS = [
  ["orange", "white"],
  ["yellow", "blue"],
  ["red", "black"],
  ["green", "white"],
  ["blue", "orange"],
  ["black", "yellow"],
] as const;
export type BibColour = (typeof BIB_PAIRS)[number][number];

export const FairTeamsBody = z.object({
  players: z
    .array(z.object({ id: z.string().min(1).max(80), position: FairPosition.optional(), level: z.number().int().min(1).max(5).optional() }))
    .min(2)
    .max(40)
    .refine((ps) => new Set(ps.map((p) => p.id)).size === ps.length, { message: "Duplicate player id" }),
  seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
});
export type FairTeamsBody = z.infer<typeof FairTeamsBody>;
export type FairTeamsInput = { id: string; position?: FairPosition; level?: number };

export type FairSide = { bib: BibColour; playerIds: string[]; totalLevel: number; positions: Record<FairPosition, number> };
export type FairTeamsResult = { seed: number; sides: [FairSide, FairSide]; levelDiff: number };

/** mulberry32 — tiny deterministic PRNG. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEFAULT_LEVEL = 3;
const POS_ORDER: Record<FairPosition, number> = { GK: 0, DF: 1, MF: 2, FW: 3, ANY: 4 };

/**
 * Splits players into two balanced sides. Deterministic for (players, seed).
 * Guarantees: side sizes differ by ≤ 1; goalkeepers are spread first (≤ 1 apart); within each position the sides
 * alternate; a final pass swaps same-position pairs while that reduces the level gap.
 */
export function fairTeams(players: FairTeamsInput[], seed: number): FairTeamsResult {
  const rnd = seededRandom(seed);
  const pool = players.map((p) => ({ id: p.id, position: p.position ?? ("ANY" as FairPosition), level: p.level ?? DEFAULT_LEVEL }));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const shuffledIndex = new Map(pool.map((p, i) => [p.id, i]));
  pool.sort((a, b) => POS_ORDER[a.position] - POS_ORDER[b.position] || b.level - a.level || shuffledIndex.get(a.id)! - shuffledIndex.get(b.id)!);

  const cap = Math.ceil(pool.length / 2);
  const sides: { ps: typeof pool; level: number }[] = [
    { ps: [], level: 0 },
    { ps: [], level: 0 },
  ];
  const countPos = (s: (typeof sides)[number], pos: FairPosition) => s.ps.filter((p) => p.position === pos).length;
  for (const p of pool) {
    const [a, b] = sides as [(typeof sides)[number], (typeof sides)[number]];
    let pick: 0 | 1;
    if (a.ps.length >= cap) pick = 1;
    else if (b.ps.length >= cap) pick = 0;
    else {
      const pa = countPos(a, p.position);
      const pb = countPos(b, p.position);
      if (pa !== pb) pick = pa < pb ? 0 : 1;
      else if (a.level !== b.level) pick = a.level < b.level ? 0 : 1;
      else if (a.ps.length !== b.ps.length) pick = a.ps.length < b.ps.length ? 0 : 1;
      else pick = rnd() < 0.5 ? 0 : 1;
    }
    sides[pick]!.ps.push(p);
    sides[pick]!.level += p.level;
  }

  // Improvement: best same-position swap while it shrinks |diff|.
  for (let iter = 0; iter < 100; iter++) {
    const [a, b] = sides as [(typeof sides)[number], (typeof sides)[number]];
    const diff = a.level - b.level;
    let best: { i: number; j: number; gap: number } | null = null;
    for (let i = 0; i < a.ps.length; i++) {
      for (let j = 0; j < b.ps.length; j++) {
        const x = a.ps[i]!;
        const y = b.ps[j]!;
        if (x.position !== y.position || x.level === y.level) continue;
        const gap = Math.abs(diff - 2 * (x.level - y.level));
        if (gap < Math.abs(diff) && (!best || gap < best.gap)) best = { i, j, gap };
      }
    }
    if (!best) break;
    const x = a.ps[best.i]!;
    const y = b.ps[best.j]!;
    a.ps[best.i] = y;
    b.ps[best.j] = x;
    a.level += y.level - x.level;
    b.level += x.level - y.level;
  }

  const pair = BIB_PAIRS[Math.floor(rnd() * BIB_PAIRS.length)]!;
  const toSide = (s: (typeof sides)[number], bib: BibColour): FairSide => {
    const positions = { GK: 0, DF: 0, MF: 0, FW: 0, ANY: 0 } as Record<FairPosition, number>;
    for (const p of s.ps) positions[p.position]++;
    return { bib, playerIds: s.ps.map((p) => p.id), totalLevel: s.level, positions };
  };
  const out: [FairSide, FairSide] = [toSide(sides[0]!, pair[0]), toSide(sides[1]!, pair[1])];
  return { seed, sides: out, levelDiff: Math.abs(out[0].totalLevel - out[1].totalLevel) };
}

// ── 2. Heat & weather ───────────────────────────────────────────────────────
export const HEAT_RISKS = ["none", "caution", "danger"] as const;
export type HeatRisk = (typeof HEAT_RISKS)[number];
/** Kuwait-summer thresholds (°C) applied to max(air, feels-like) — see DECISIONS E-5. */
export const HEAT_THRESHOLDS = { caution: 38, danger: 45 } as const;

export function heatRiskFor(feelsLikeC: number, airC: number = feelsLikeC): HeatRisk {
  const t = Math.max(feelsLikeC, airC);
  if (t >= HEAT_THRESHOLDS.danger) return "danger";
  if (t >= HEAT_THRESHOLDS.caution) return "caution";
  return "none";
}

export const WeatherQuery = z.object({ lat, lng, at: isoDateTime });
export type WeatherSlot = { startsAt: string; temperatureC: number; feelsLikeC: number; heatRisk: HeatRisk };
export type WeatherDTO = {
  at: string;
  hourStartsAt: string;
  timezone: string;
  temperatureC: number;
  feelsLikeC: number;
  windKmh: number;
  precipitationChancePct: number | null;
  sunset: string | null;
  sunrise: string | null;
  heatRisk: HeatRisk;
  /** Up to 3 cooler hours the same local day (only when heatRisk ≠ none). */
  coolerSlots: WeatherSlot[];
  source: "open-meteo";
};

// ── 3. Prayer times ─────────────────────────────────────────────────────────
export const PRAYERS = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;
export type PrayerName = (typeof PRAYERS)[number];

export const PrayerTimesQuery = z.object({
  lat,
  lng,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  country: z.string().length(2).toUpperCase().optional(),
});
export const PrayerClashQuery = z.object({
  lat,
  lng,
  start: isoDateTime,
  durationMin: z.coerce.number().int().min(15).max(360),
  country: z.string().length(2).toUpperCase().optional(),
});

export type PrayerTime = { name: PrayerName; at: string; local: string };
export type PrayerTimesDTO = { date: string; timezone: string; method: { id: number; name: string }; times: PrayerTime[]; sunrise: string | null; source: "aladhan" };
export type PrayerClashDTO = { start: string; end: string; timezone: string; method: { id: number; name: string }; clashes: PrayerTime[]; clear: boolean };

/** Prayers whose time t satisfies start ≤ t < end. */
export function prayerClashes(times: PrayerTime[], start: Date, end: Date): PrayerTime[] {
  return times.filter((p) => {
    const t = Date.parse(p.at);
    return t >= start.getTime() && t < end.getTime();
  });
}

// ── 4. Cost splitter ────────────────────────────────────────────────────────
export const COST_MODES = ["total", "per_player"] as const;
export const CostMode = z.enum(COST_MODES);
export type CostMode = z.infer<typeof CostMode>;

export const PutCostsBody = z.object({
  mode: CostMode,
  amountMinor: z.number().int().min(0).max(100_000_000),
  currency: z.string().length(3).toUpperCase(),
  note: z.string().max(200).optional(),
  players: z.array(z.object({ userId: uuid, paid: z.boolean() })).max(40).optional(),
});
export type PutCostsBody = z.infer<typeof PutCostsBody>;
export const MarkPaidBody = z.object({ paid: z.boolean() });

export type CostPlayerDTO = { userId: string; displayName: string; shareMinor: number | null; paid: boolean; paidAt: string | null };
export type GameCostsDTO = {
  gameId: string;
  configured: boolean;
  mode: CostMode | null;
  amountMinor: number | null;
  currency: string | null;
  note: string;
  totalMinor: number | null;
  players: CostPlayerDTO[];
  collectedMinor: number;
  outstandingMinor: number;
  canEdit: boolean;
  updatedAt: string | null;
};

/** Splits a total into n shares in minor units; the first `total mod n` shares carry the extra unit. */
export function splitMinor(totalMinor: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(totalMinor / n);
  const rem = totalMinor - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0));
}

// ── 5. Best-day poll ────────────────────────────────────────────────────────
export const POLL_SCOPES = ["game", "group"] as const;
export const PollScope = z.enum(POLL_SCOPES);
export type PollScope = z.infer<typeof PollScope>;

export const CreatePollBody = z.object({
  scope: PollScope,
  scopeId: uuid,
  title: z.string().trim().max(120).optional(),
  options: z
    .array(z.object({ startsAt: isoDateTime, durationMin: z.number().int().min(15).max(360).optional() }))
    .min(2)
    .max(7)
    .refine((o) => new Set(o.map((x) => Date.parse(x.startsAt))).size === o.length, { message: "Duplicate option" }),
});
export type CreatePollBody = z.infer<typeof CreatePollBody>;
export const PollListQuery = z.object({ scope: PollScope, scopeId: uuid });
export const VoteBody = z.object({ optionIds: z.array(uuid).max(7) });
export const ClosePollBody = z.object({ winningOptionId: uuid.optional() });

export type PollOptionDTO = {
  id: string;
  startsAt: string;
  durationMin: number | null;
  votes: number;
  voters: { userId: string; displayName: string }[];
  mine: boolean;
};
export type PollDTO = {
  id: string;
  scope: PollScope;
  scopeId: string;
  title: string;
  status: "open" | "closed";
  createdBy: string | null;
  createdAt: string;
  closedAt: string | null;
  options: PollOptionDTO[];
  /** Most votes (earliest option breaks ties); the organizer's pick once closed. Null with no votes. */
  winningOptionId: string | null;
  voterCount: number;
  canManage: boolean;
};

// ── 6. Who brings what ──────────────────────────────────────────────────────
export const ITEM_KINDS = ["ball", "bibs", "cones", "water", "first_aid", "pump", "custom"] as const;
export const ItemKind = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof ItemKind>;
export const MAX_ITEMS_PER_GAME = 30;

export const AddItemBody = z
  .object({ kind: ItemKind, label: z.string().trim().min(1).max(60).optional(), quantity: z.number().int().min(1).max(50).default(1) })
  .refine((b) => b.kind !== "custom" || !!b.label, { message: "Custom items need a label", path: ["label"] });
export type AddItemBody = z.infer<typeof AddItemBody>;

export type BringItemDTO = {
  id: string;
  kind: ItemKind;
  label: string | null;
  quantity: number;
  claimedBy: { userId: string; displayName: string } | null;
  claimedAt: string | null;
  createdAt: string;
};
export type GameItemsDTO = { gameId: string; items: BringItemDTO[]; canEdit: boolean };

export const GameIdParam = z.object({ gameId: uuid });
export const GameItemParam = z.object({ gameId: uuid, itemId: uuid });
export const GameUserParam = z.object({ gameId: uuid, userId: uuid });
