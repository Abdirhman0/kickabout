// In-memory career graph for /discover/connect, loaded from Postgres once per api process (lazy, shared promise).
// ~220 k players, ~21 k clubs, ~670 k dated stints → typed arrays of ≈ 10 MB plus the uuid maps.
import type { Sql } from "../../lib/deps.ts";
import { ConnectGraph, toRange, type StintColumns } from "./pathfinder.ts";

export type LoadedGraph = {
  graph: ConnectGraph;
  playerIds: string[];
  clubIds: string[];
  playerIdx: Map<string, number>;
  clubIdx: Map<string, number>;
  loadedAt: number;
  loadMs: number;
};

const REFRESH_MS = 6 * 60 * 60_000;
const BATCH = 50_000;

export async function loadGraph(sql: Sql): Promise<LoadedGraph> {
  const t0 = performance.now();
  const players = await sql<
    { id: string; notability: number }[]
  >`select id, notability from players order by id`;
  const clubs = await sql<{ id: string; notability: number }[]>`select id, notability from teams order by id`;
  const playerIdx = new Map(players.map((p, i) => [p.id, i]));
  const clubIdx = new Map(clubs.map((c, i) => [c.id, i]));
  let cap = 1 << 16;
  let n = 0;
  let cols: StintColumns = {
    player: new Int32Array(cap),
    club: new Int32Array(cap),
    start: new Int16Array(cap),
    end: new Int16Array(cap),
  };
  const grow = () => {
    cap *= 2;
    const next: StintColumns = {
      player: new Int32Array(cap),
      club: new Int32Array(cap),
      start: new Int16Array(cap),
      end: new Int16Array(cap),
    };
    next.player.set(cols.player);
    next.club.set(cols.club);
    next.start.set(cols.start);
    next.end.set(cols.end);
    cols = next;
  };
  await sql<{ player_id: string; team_id: string; start_year: number | null; end_year: number | null }[]>`
    select player_id, team_id, start_year, end_year from player_career where start_year is not null`.cursor(
    BATCH,
    (rows) => {
      for (const r of rows) {
        const p = playerIdx.get(r.player_id);
        const c = clubIdx.get(r.team_id);
        const range = toRange(r.start_year, r.end_year);
        if (p === undefined || c === undefined || !range) continue;
        if (n === cap) grow();
        cols.player[n] = p;
        cols.club[n] = c;
        cols.start[n] = range[0];
        cols.end[n] = range[1];
        n++;
      }
    },
  );
  const graph = new ConnectGraph(
    players.map((p) => p.notability),
    clubs.map((c) => c.notability),
    {
      player: cols.player.slice(0, n),
      club: cols.club.slice(0, n),
      start: cols.start.slice(0, n),
      end: cols.end.slice(0, n),
    },
  );
  return {
    graph,
    playerIds: players.map((p) => p.id),
    clubIds: clubs.map((c) => c.id),
    playerIdx,
    clubIdx,
    loadedAt: Date.now(),
    loadMs: Math.round(performance.now() - t0),
  };
}

type Slot = { current: LoadedGraph | null; pending: Promise<LoadedGraph> | null };
const slots = new WeakMap<Sql, Slot>();

/** Returns the loaded graph, loading it on first use; a stale graph (> 6 h) is served while it reloads in the background. */
export async function getGraph(sql: Sql): Promise<LoadedGraph> {
  let slot = slots.get(sql);
  if (!slot) slots.set(sql, (slot = { current: null, pending: null }));
  const s = slot;
  const start = () =>
    (s.pending ??= loadGraph(sql)
      .then((g) => (s.current = g))
      .finally(() => (s.pending = null)));
  if (s.current) {
    if (Date.now() - s.current.loadedAt > REFRESH_MS) void start().catch(() => undefined);
    return s.current;
  }
  return start();
}

/** Drops the cached graph (tests / after an ETL reload). */
export function invalidateGraph(sql: Sql): void {
  slots.delete(sql);
}
