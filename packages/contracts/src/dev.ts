import { z } from "zod";

export const BudgetPool = z.enum(["auto_reference", "auto_live", "manual"]);
export type BudgetPool = z.infer<typeof BudgetPool>;

export const BudgetStatus = z.object({
  day: z.string(),
  resetsAt: z.string(),
  totalLimit: z.number().int(),
  totalUsed: z.number().int(),
  providerConfigured: z.boolean(),
  pools: z.array(
    z.object({ pool: BudgetPool, used: z.number().int(), reserved: z.number().int(), limit: z.number().int(), exhausted: z.boolean() }),
  ),
  showcase: z
    .object({ id: z.string().uuid(), startUtc: z.string(), durationMin: z.number().int(), reserveCalls: z.number().int(), usedCalls: z.number().int(), status: z.string() })
    .nullable(),
  replay: z.object({ id: z.string().uuid(), kind: z.string(), sourceDate: z.string(), speed: z.number(), status: z.string(), startedAt: z.string() }).nullable(),
  lastTickAt: z.string().nullable(),
  nextTickAt: z.string().nullable(),
});
export type BudgetStatus = z.infer<typeof BudgetStatus>;

export const DevFetchBody = z.object({
  kind: z.enum(["live", "scores", "details", "reference"]),
  params: z.object({ ids: z.array(z.string()).max(20).optional(), date: z.string().optional(), leagueId: z.string().optional(), season: z.number().int().optional() }).default({}),
});
export const ShowcaseBody = z.object({ startUtc: z.string().datetime(), durationMin: z.number().int().min(5).max(120).default(15) });
export const ReplayBody = z.object({ kind: z.enum(["recorded", "historical"]), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), speed: z.number().refine((s) => [1, 6, 10, 60].includes(s)).default(6) });
export const HistoricalReplayBody = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), fixtureIds: z.array(z.number().int()).max(20).optional(), speed: z.number().default(6) });
