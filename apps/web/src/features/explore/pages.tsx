// Explore tab (§10.4): world knowledge graph, focus + dimming, season slider, side panel, palette integration.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { NODE_TYPES, type CountryDetail, type Neighborhood, type NodeType } from "@pw/contracts";
import { Button, EmptyState, ErrorState, Panel, cx } from "@pw/ui";
import { ApiError, get } from "../../lib/api.ts";
import { usePaletteTargets } from "../../lib/stores.ts";
import { PlayerSummary, TeamSummary, useNum } from "../entities/components.tsx";
import { degree } from "./focus.ts";
import { GraphCanvas, type GraphCanvasHandle, typeColors } from "./GraphCanvas.tsx";
import { loadWorldGraph, type Progress, type WorldGraph } from "./graphData.ts";

function useWorldGraph() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const q = useQuery({
    queryKey: ["world-graph"],
    queryFn: ({ signal }) => loadWorldGraph(setProgress, signal),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
  });
  return { ...q, progress };
}

function ProgressBar({ p }: { p: Progress | null }) {
  const { t } = useTranslation("explore");
  const pct = p && p.total ? Math.round((p.loaded / p.total) * 100) : 0;
  return (
    <div className="absolute inset-0 grid place-items-center" role="status" aria-live="polite">
      <div className="w-[320px] max-w-[80vw] flex flex-col gap-2">
        <p className="text-text-md text-[13px]">{t("loading", { pct })}</p>
        <div className="h-1 bg-bg-2 rounded-sm overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-turf transition-[width] duration-200" style={{ width: `${pct}%` }} data-testid="graph-progress" />
        </div>
        {p && <p className="text-text-lo text-[12px]">{t(`stage.${p.stage}`)}</p>}
      </div>
    </div>
  );
}

function Legend({ world }: { world: WorldGraph }) {
  const { t } = useTranslation("explore");
  const num = useNum();
  const palette = useMemo(() => typeColors(), []);
  const counts = useMemo(() => {
    const c = new Array(NODE_TYPES.length).fill(0) as number[];
    for (const ty of world.nodes.type) c[ty]!++;
    return c;
  }, [world]);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-text-md">
      {NODE_TYPES.map((ty, i) => (
        <span key={ty} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2 rounded-full" style={{ background: palette[i] }} />
          {t(`legend.${ty}`)} <span className="font-mono text-text-lo">{num(counts[i]!)}</span>
        </span>
      ))}
    </div>
  );
}

function SeasonSlider({ min, max, value, onChange }: { min: number; max: number; value: number | null; onChange: (s: number | null) => void }) {
  const { t } = useTranslation("explore");
  return (
    <div className="flex items-center gap-3 min-w-0">
      <label className="flex items-center gap-2 text-[13px] text-text-md shrink-0">
        <input type="checkbox" checked={value === null} onChange={(e) => onChange(e.target.checked ? null : max)} className="accent-[var(--turf)]" data-testid="season-all" />
        {t("season.all")}
      </label>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value ?? max}
        disabled={value === null}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={t("season.label")}
        className="w-full min-w-[120px] accent-[var(--turf)] disabled:opacity-40"
        dir="ltr"
        data-testid="season-slider"
      />
      <span className="font-mono text-[13px] w-[64px] shrink-0 text-end" dir="ltr">
        {value === null ? "—" : t("season.value", { season: value, next: String((value + 1) % 100).padStart(2, "0") })}
      </span>
    </div>
  );
}

function SidePanel({ world, focus, outside, adjacencyDegree, onClear }: { world: WorldGraph; focus: number | null; outside: string | null; adjacencyDegree: number; onClear: () => void }) {
  const { t } = useTranslation("explore");
  const { t: te } = useTranslation("entities");
  if (focus === null) return <EmptyState text={t("panel.empty")} />;
  const id = outside ?? world.meta.ids[world.nodes.idIndex[focus]!]!;
  const type: NodeType = outside ? "player" : NODE_TYPES[world.nodes.type[focus]!]!;
  const label = world.meta.labels[world.nodes.idIndex[focus]!]!;
  const page =
    type === "club" ? { to: "/team/$id", params: { id } } : type === "player" ? { to: "/player/$id", params: { id } } : type === "league" ? { to: "/league/$id", params: { id } } : null;
  return (
    <div className="flex flex-col gap-4" data-testid="side-panel">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] uppercase tracking-[0.04em] text-text-lo">{t(`types.${type}`)}</span>
        <Button variant="ghost" size="sm" onClick={onClear} aria-label={t("focus.clear")}>
          <X size={16} strokeWidth={1.5} aria-hidden />
        </Button>
      </div>
      {outside && <p className="text-[12px] text-warn">{t("focus.outside")}</p>}
      {type === "club" ? <TeamSummary id={id} compact /> : type === "player" ? <PlayerSummary id={id} compact /> : <h2 className="font-display uppercase tracking-[0.04em] text-[20px]">{label}</h2>}
      {!outside && <p className="text-[13px] text-text-md">{t("focus.neighbors", { count: adjacencyDegree })}</p>}
      {page && (
        <Link {...(page as { to: "/team/$id"; params: { id: string } })} className="text-info text-[14px] hover:underline">
          {t("focus.openPage")}
        </Link>
      )}
      {type === "country" && (
        <Link to="/country/$iso2" params={{ iso2: id }} className="text-info text-[14px] hover:underline">
          {te("pages.CountryPage")}
        </Link>
      )}
    </div>
  );
}

export function ExplorePage() {
  const { t } = useTranslation("explore");
  const { t: tc } = useTranslation();
  const num = useNum();
  const search = useSearch({ strict: false }) as { focus?: string; season?: number };
  const navigate = useNavigate();
  const world = useWorldGraph();
  const canvas = useRef<GraphCanvasHandle>(null);
  const [fps, setFps] = useState<number | null>(null);
  const [outside, setOutside] = useState<string | null>(null);
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  // bumped when the canvas rebuilds its season adjacency, so the side panel's degree is never one season behind
  const [, setAdjVersion] = useState(0);
  const onAdjacency = useCallback(() => setAdjVersion((v) => v + 1), []);
  const [showFps] = useState(() => typeof window !== "undefined" && /[?&]fps=1/.test(window.location.search));

  const w = world.data;
  const current = w?.meta.seasons.max ?? new Date().getUTCFullYear();
  const season = search.season ?? null;

  const setUrl = useCallback(
    (focus: string | undefined, s: number | null) => {
      void navigate({ to: "/explore", search: { focus, season: s ?? undefined }, replace: true });
    },
    [navigate],
  );

  /** Focus by entity id: world-tier node, else load its neighborhood and focus the first world neighbor (detail tier). */
  const focusEntity = useCallback(
    async (id: string | null) => {
      if (!w) return;
      if (!id) {
        setOutside(null);
        setFocusIdx(null);
        return;
      }
      if (/^[A-Za-z]{2}$/.test(id)) {
        // countries are addressed by ISO2 in search results / URLs; graph nodes carry the uuid
        const c = await get<CountryDetail>(`/countries/${id}`).catch(() => null);
        if (c) id = c.id;
      }
      const i = w.indexById.get(id);
      if (i !== undefined) {
        setOutside(null);
        setFocusIdx(i);
        return;
      }
      try {
        const nb = await get<Neighborhood>(`/graph/neighborhood/${id}?hops=1`);
        const anchor = nb.nodes.find((n) => n.distance === 1 && w.indexById.has(n.id));
        if (anchor) {
          setOutside(id);
          setFocusIdx(w.indexById.get(anchor.id)!);
        }
      } catch {
        /* unknown id: ignore */
      }
    },
    [w],
  );

  // URL → focus
  useEffect(() => {
    void focusEntity(search.focus ?? null);
  }, [search.focus, focusEntity]);

  // palette → focus (camera animates via focus change)
  useEffect(() => {
    if (!w) return;
    usePaletteTargets.getState().set({ focusGraphNode: (id: string) => setUrl(id, season) });
    return () => usePaletteTargets.getState().set({ focusGraphNode: null });
  }, [w, setUrl, season]);

  const onSelect = useCallback(
    (i: number | null) => {
      if (!w) return;
      setUrl(i === null ? undefined : w.meta.ids[w.nodes.idIndex[i]!], season);
    },
    [w, setUrl, season],
  );

  const deg = focusIdx !== null && canvas.current?.adjacency() ? degree(canvas.current.adjacency()!, focusIdx) : 0;

  return (
    <div className="absolute inset-0 flex flex-col md:flex-row" data-testid="explore">
      <div className="relative flex-1 min-h-[360px] bg-bg-0">
        {world.isPending && <ProgressBar p={world.progress} />}
        {world.error && (
          <div className="absolute inset-0 grid place-items-center p-6">
            {world.error instanceof ApiError && world.error.status === 404 ? (
              <EmptyState text={t("notBuilt")} />
            ) : (
              <ErrorState text={t("error")} retryLabel={tc("state.retry")} onRetry={() => void world.refetch()} />
            )}
          </div>
        )}
        {w && <GraphCanvas ref={canvas} world={w} season={season} current={current} focus={focusIdx} onSelect={onSelect} onAdjacency={onAdjacency} onFps={showFps ? setFps : undefined} />}
        {w && (
          <div className="absolute inset-x-0 top-0 p-3 flex flex-col gap-2 pointer-events-none">
            <div className="pointer-events-auto self-start bg-bg-1 border border-line rounded-md px-3 py-2 flex flex-col gap-1">
              <Legend world={w} />
              <p className="text-[12px] text-text-lo">
                {t("stats", { nodes: num(w.meta.nodeCount), edges: num(w.meta.edgeCount) })} · {t("threshold", { n: w.meta.notabilityThreshold })}
                {fps !== null && <span className="font-mono ms-2" data-testid="fps">{t("fps", { fps })}</span>}
              </p>
            </div>
            <Link
              to="/explore/moments"
              className="pointer-events-auto self-start h-8 px-3 inline-flex items-center bg-bg-1 border border-line rounded-md text-[13px] text-info hover:border-text-lo"
              data-testid="explore-moments-link"
            >
              {tc("sim:pages.MomentsPage")}
            </Link>
          </div>
        )}
        {w && (
          <div className="absolute inset-x-0 bottom-0 p-3">
            <div className="bg-bg-1 border border-line rounded-md px-3 py-2 max-w-[640px]">
              <SeasonSlider min={w.meta.seasons.min} max={w.meta.seasons.max} value={season} onChange={(s) => setUrl(search.focus, s)} />
            </div>
          </div>
        )}
      </div>
      <Panel as="aside" className={cx("md:w-[340px] shrink-0 rounded-none border-0 border-t md:border-t-0 md:border-s border-line p-4 overflow-auto")}>
        {w ? <SidePanel world={w} focus={focusIdx} outside={outside} adjacencyDegree={deg} onClear={() => setUrl(undefined, season)} /> : null}
        <p className="mt-6 text-[12px] text-text-lo">{t("attribution")}</p>
      </Panel>
    </div>
  );
}
