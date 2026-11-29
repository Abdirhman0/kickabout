// "How are they connected?" — shortest teammate chains over the player↔club career graph (PLAN_V2 §4).
//
// Model: two players are linked when they had stints at the same club whose season ranges overlap.
// Stints are half-open season ranges [start, end): Wikidata P580/P582 years, where P582 is the calendar year the
// player left (a summer move), so Messi FC Barcelona 2004–2021 = seasons 2004/05 … 2020/21. A stint whose end equals
// its start (loan / short spell) covers that one season; an open stint (current club) runs to OPEN_END.
// A club endpoint is a pseudo-player with one all-time stint at that club ("links to everyone who played there").
//
// Search: level-synchronous bidirectional BFS over players. A level is expanded club by club: the frontier's stint
// ranges at a club are merged, then the club's stint list (pre-sorted by player notability, cut at the floor) is
// scanned once — O(stints of touched clubs) per level instead of O(frontier × club size). Intermediate players must
// have notability ≥ floor (recognisable chains); the two endpoints are always allowed. Among all shortest chains the
// one with the most notable "weakest" intermediate (then highest total notability) wins; alternatives are other
// shortest chains through different meeting players.

export const OPEN_END = 32767;
const ALL_TIME_START = -32768;

export type StintColumns = {
  player: Int32Array;
  club: Int32Array;
  /** First season (inclusive). */
  start: Int16Array;
  /** First season NOT covered (exclusive); OPEN_END for a current stint. */
  end: Int16Array;
};

export type Endpoint = { kind: "player" | "club"; idx: number };
export type Link = { club: number; from: number; to: number };
export type RawPath = { nodes: Endpoint[]; links: Link[]; hops: number; score: { min: number; sum: number } };
export type SearchResult =
  | { found: true; hops: number; paths: RawPath[]; expanded: number }
  | { found: false; reason: "same_entity" | "no_career_data" | "no_path_within_max_hops"; expanded: number };

export type SearchOptions = { maxHops: number; floor: number; alternatives: number };

/** Converts a raw (start, end) row to the half-open model. Returns null for undated / inverted rows. */
export function toRange(start: number | null, end: number | null): [number, number] | null {
  if (start === null) return null;
  if (end === null) return [start, OPEN_END];
  if (end < start) return null;
  return [start, end === start ? start + 1 : end];
}

export class ConnectGraph {
  readonly nPlayers: number;
  readonly nClubs: number;
  readonly playerNotability: Uint16Array;
  readonly clubNotability: Uint16Array;
  readonly st: StintColumns;
  private readonly pOff: Int32Array;
  private readonly pStints: Int32Array;
  private readonly cOff: Int32Array;
  private readonly cStints: Int32Array;

  constructor(playerNotability: ArrayLike<number>, clubNotability: ArrayLike<number>, stints: StintColumns) {
    this.nPlayers = playerNotability.length;
    this.nClubs = clubNotability.length;
    this.playerNotability = Uint16Array.from(playerNotability, (n) => Math.max(0, Math.min(65535, n)));
    this.clubNotability = Uint16Array.from(clubNotability, (n) => Math.max(0, Math.min(65535, n)));
    this.st = stints;
    const m = stints.player.length;
    // CSR per player
    this.pOff = new Int32Array(this.nPlayers + 1);
    for (let i = 0; i < m; i++) this.pOff[stints.player[i]! + 1]!++;
    for (let i = 0; i < this.nPlayers; i++) this.pOff[i + 1]! += this.pOff[i]!;
    this.pStints = new Int32Array(m);
    const pFill = this.pOff.slice(0, this.nPlayers);
    for (let i = 0; i < m; i++) this.pStints[pFill[stints.player[i]!]!++] = i;
    // CSR per club, each list sorted by player notability desc (so a floor is a prefix)
    this.cOff = new Int32Array(this.nClubs + 1);
    for (let i = 0; i < m; i++) this.cOff[stints.club[i]! + 1]!++;
    for (let i = 0; i < this.nClubs; i++) this.cOff[i + 1]! += this.cOff[i]!;
    this.cStints = new Int32Array(m);
    const cFill = this.cOff.slice(0, this.nClubs);
    for (let i = 0; i < m; i++) this.cStints[cFill[stints.club[i]!]!++] = i;
    const pn = this.playerNotability;
    for (let c = 0; c < this.nClubs; c++) {
      const a = this.cOff[c]!;
      const b = this.cOff[c + 1]!;
      if (b - a > 1)
        this.cStints.subarray(a, b).sort((x, y) => pn[stints.player[y]!]! - pn[stints.player[x]!]! || x - y);
    }
  }

  /** Convenience for tests: rows of {player, club, start, end} with raw (inclusive, nullable) years. */
  static fromRows(
    playerNotability: ArrayLike<number>,
    clubNotability: ArrayLike<number>,
    rows: { player: number; club: number; start: number | null; end: number | null }[],
  ): ConnectGraph {
    const kept = rows.flatMap((r) => {
      const range = toRange(r.start, r.end);
      return range ? [{ ...r, range }] : [];
    });
    return new ConnectGraph(playerNotability, clubNotability, {
      player: Int32Array.from(kept, (r) => r.player),
      club: Int32Array.from(kept, (r) => r.club),
      start: Int16Array.from(kept, (r) => r.range[0]),
      end: Int16Array.from(kept, (r) => r.range[1]),
    });
  }

  get stintCount(): number {
    return this.st.player.length;
  }

  playerStintCount(p: number): number {
    return this.pOff[p + 1]! - this.pOff[p]!;
  }

  clubStintCount(c: number): number {
    return this.cOff[c + 1]! - this.cOff[c]!;
  }

  playerHasClub(p: number, club: number): boolean {
    for (let k = this.pOff[p]!; k < this.pOff[p + 1]!; k++)
      if (this.st.club[this.pStints[k]!] === club) return true;
    return false;
  }

  find(from: Endpoint, to: Endpoint, opts: SearchOptions): SearchResult {
    return new Search(this, from, to, opts).run();
  }

  /** @internal stints of a real player as flat [club, a, b] triples */
  stintsOfPlayer(p: number, out: number[]): void {
    for (let k = this.pOff[p]!; k < this.pOff[p + 1]!; k++) {
      const s = this.pStints[k]!;
      out.push(this.st.club[s]!, this.st.start[s]!, this.st.end[s]!);
    }
  }

  /** @internal scan a club list down to the floor */
  scanClub(club: number, floor: number, cb: (player: number, a: number, b: number) => void): void {
    const pn = this.playerNotability;
    const { player, start, end } = this.st;
    for (let k = this.cOff[club]!; k < this.cOff[club + 1]!; k++) {
      const s = this.cStints[k]!;
      const v = player[s]!;
      if (pn[v]! < floor) break;
      cb(v, start[s]!, end[s]!);
    }
  }
}

const overlaps = (a: number, b: number, c: number, d: number) => a < d && c < b;

function mergeRanges(flat: number[]): number[] {
  if (flat.length <= 2) return flat;
  const pairs: [number, number][] = [];
  for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i]!, flat[i + 1]!]);
  pairs.sort((x, y) => x[0] - y[0]);
  const out: number[] = [];
  for (const [a, b] of pairs) {
    const n = out.length;
    if (n && a <= out[n - 1]!) out[n - 1] = Math.max(out[n - 1]!, b);
    else out.push(a, b);
  }
  return out;
}

function anyOverlap(merged: number[], a: number, b: number): boolean {
  for (let i = 0; i < merged.length; i += 2) {
    if (merged[i]! >= b) return false; // sorted by start
    if (overlaps(merged[i]!, merged[i + 1]!, a, b)) return true;
  }
  return false;
}

type Score = { min: number; sum: number };
const better = (x: Score, y: Score) => x.min > y.min || (x.min === y.min && x.sum > y.sum);
const PRED_CAP = 6;
const MEET_CAP = 24;

/** One query. Node ids: players 0..N-1, the "from" club pseudo-node N, the "to" club pseudo-node N+1. */
class Search {
  private readonly N: number;
  private readonly S: number;
  private readonly T: number;
  private readonly distS: Int8Array;
  private readonly distT: Int8Array;
  private expanded = 0;
  private readonly memo = new Map<string, { chain: number[]; score: Score }>();

  constructor(
    private readonly g: ConnectGraph,
    private readonly from: Endpoint,
    private readonly to: Endpoint,
    private readonly opts: SearchOptions,
  ) {
    this.N = g.nPlayers;
    this.S = from.kind === "player" ? from.idx : this.N;
    this.T = to.kind === "player" ? to.idx : this.N + 1;
    this.distS = new Int8Array(this.N + 2).fill(-1);
    this.distT = new Int8Array(this.N + 2).fill(-1);
  }

  private stints(u: number, out: number[] = []): number[] {
    if (u < this.N) this.g.stintsOfPlayer(u, out);
    else out.push((u === this.N ? this.from : this.to).idx, ALL_TIME_START, OPEN_END);
    return out;
  }

  private notab(u: number): number {
    return u < this.N ? this.g.playerNotability[u]! : 0;
  }

  /** Calls cb for every allowed neighbour of the frontier (deduplicated by the caller via dist). */
  private expandLevel(frontier: number[], dist: Int8Array, depth: number): number[] {
    const byClub = new Map<number, number[]>();
    const buf: number[] = [];
    for (const u of frontier) {
      buf.length = 0;
      this.stints(u, buf);
      for (let i = 0; i < buf.length; i += 3) {
        const c = buf[i]!;
        let l = byClub.get(c);
        if (!l) byClub.set(c, (l = []));
        l.push(buf[i + 1]!, buf[i + 2]!);
      }
    }
    const next: number[] = [];
    const merged = new Map<number, number[]>();
    for (const [c, flat] of byClub) {
      const m = mergeRanges(flat);
      merged.set(c, m);
      this.g.scanClub(c, this.opts.floor, (v, a, b) => {
        this.expanded++;
        if (dist[v] !== -1) return;
        if (anyOverlap(m, a, b)) {
          dist[v] = depth + 1;
          next.push(v);
        }
      });
    }
    for (const e of [this.S, this.T]) {
      if (dist[e] !== -1) continue;
      const es = this.stints(e);
      for (let i = 0; i < es.length; i += 3) {
        const m = merged.get(es[i]!);
        if (m && anyOverlap(m, es[i + 1]!, es[i + 2]!)) {
          dist[e] = depth + 1;
          next.push(e);
          break;
        }
      }
    }
    return next;
  }

  /** Best overlapping club between two adjacent nodes (longest shared spell, then most notable club). */
  link(u: number, v: number): Link | null {
    const a = this.stints(u);
    const b = this.stints(v);
    let best: Link | null = null;
    let bestLen = -1;
    for (let i = 0; i < a.length; i += 3)
      for (let j = 0; j < b.length; j += 3) {
        if (a[i] !== b[j] || !overlaps(a[i + 1]!, a[i + 2]!, b[j + 1]!, b[j + 2]!)) continue;
        const from = Math.max(a[i + 1]!, b[j + 1]!);
        const to = Math.min(a[i + 2]!, b[j + 2]!);
        const len = to - from;
        const club = a[i]!;
        if (
          len > bestLen ||
          (len === bestLen && best && this.g.clubNotability[club]! > this.g.clubNotability[best.club]!)
        ) {
          best = { club, from, to };
          bestLen = len;
        }
      }
    return best;
  }

  /** Neighbours of u at exactly `want` on `dist`, most notable first (capped). */
  private preds(u: number, dist: Int8Array, want: number): number[] {
    const seen = new Set<number>();
    const us = this.stints(u);
    for (let i = 0; i < us.length; i += 3) {
      const [c, a, b] = [us[i]!, us[i + 1]!, us[i + 2]!];
      this.g.scanClub(c, this.opts.floor, (v, va, vb) => {
        if (v !== u && dist[v] === want && overlaps(a, b, va, vb)) seen.add(v);
      });
    }
    for (const e of [this.S, this.T]) if (e !== u && dist[e] === want && this.link(u, e)) seen.add(e);
    return [...seen].sort((x, y) => this.notab(y) - this.notab(x) || x - y).slice(0, PRED_CAP);
  }

  private isEndpoint(u: number): boolean {
    return u === this.S || u === this.T;
  }

  /** Best chain m → root along strictly decreasing `dist`. */
  private best(m: number, dist: Int8Array, root: number, side: string): { chain: number[]; score: Score } {
    const key = `${side}:${m}`;
    const hit = this.memo.get(key);
    if (hit) return hit;
    let res: { chain: number[]; score: Score };
    if (m === root) res = { chain: [m], score: { min: Infinity, sum: 0 } };
    else {
      res = { chain: [], score: { min: -1, sum: -1 } };
      for (const p of this.preds(m, dist, dist[m]! - 1)) {
        const sub = this.best(p, dist, root, side);
        if (better(sub.score, res.score) || res.chain.length === 0) res = sub;
      }
      res = {
        chain: [m, ...res.chain],
        score: this.isEndpoint(m)
          ? res.score
          : { min: Math.min(res.score.min, this.notab(m)), sum: res.score.sum + this.notab(m) },
      };
    }
    this.memo.set(key, res);
    return res;
  }

  run(): SearchResult {
    const { S, T } = this;
    if (this.from.kind === this.to.kind && this.from.idx === this.to.idx)
      return { found: false, reason: "same_entity", expanded: 0 };
    const empty = (e: Endpoint) =>
      (e.kind === "player" ? this.g.playerStintCount(e.idx) : this.g.clubStintCount(e.idx)) === 0;
    if (empty(this.from) || empty(this.to)) return { found: false, reason: "no_career_data", expanded: 0 };
    let fS = [S];
    let fT = [T];
    let dS = 0;
    let dT = 0;
    this.distS[S] = 0;
    this.distT[T] = 0;
    let meet: number[] = [];
    while (dS + dT < this.opts.maxHops && fS.length && fT.length) {
      if (fS.length <= fT.length) {
        fS = this.expandLevel(fS, this.distS, dS++);
        meet = fS.filter((v) => this.distT[v] !== -1);
      } else {
        fT = this.expandLevel(fT, this.distT, dT++);
        meet = fT.filter((v) => this.distS[v] !== -1);
      }
      if (meet.length) break;
    }
    if (!meet.length) return { found: false, reason: "no_path_within_max_hops", expanded: this.expanded };
    const hops = dS + dT;
    meet.sort(
      (x, y) =>
        Number(this.isEndpoint(y)) - Number(this.isEndpoint(x)) || this.notab(y) - this.notab(x) || x - y,
    );
    const candidates: RawPath[] = [];
    for (const m of meet.slice(0, MEET_CAP)) {
      const left = this.best(m, this.distS, S, "S");
      const right = this.best(m, this.distT, T, "T");
      if (left.chain[left.chain.length - 1] !== S || right.chain[right.chain.length - 1] !== T) continue;
      const ids = [...left.chain.slice().reverse(), ...right.chain.slice(1)];
      const inner = ids.filter((u) => !this.isEndpoint(u)).map((u) => this.notab(u));
      const score = {
        min: inner.length ? Math.min(...inner) : Infinity,
        sum: inner.reduce((a, b) => a + b, 0),
      };
      const links: Link[] = [];
      let ok = true;
      for (let i = 0; i + 1 < ids.length; i++) {
        const l = this.link(ids[i]!, ids[i + 1]!);
        if (!l) ok = false;
        else links.push(l);
      }
      if (!ok) continue;
      candidates.push({ nodes: ids.map((u) => this.endpointOf(u)), links, hops, score });
    }
    if (!candidates.length)
      return { found: false, reason: "no_path_within_max_hops", expanded: this.expanded };
    candidates.sort((x, y) => (better(x.score, y.score) ? -1 : better(y.score, x.score) ? 1 : 0));
    const chosen = [candidates[0]!];
    const key = (p: RawPath) => p.nodes.map((n) => `${n.kind}${n.idx}`).join(",");
    const seen = new Set([key(chosen[0]!)]);
    const inner = (p: RawPath) => new Set(p.nodes.slice(1, -1).map((n) => n.idx));
    while (chosen.length < 1 + this.opts.alternatives) {
      const used = new Set(chosen.flatMap((p) => [...inner(p)]));
      let pick: RawPath | null = null;
      let pickShared = Infinity;
      for (const c of candidates) {
        if (seen.has(key(c))) continue;
        const shared = [...inner(c)].filter((i) => used.has(i)).length;
        if (shared < pickShared) {
          pick = c;
          pickShared = shared;
        }
      }
      if (!pick) break;
      chosen.push(pick);
      seen.add(key(pick));
    }
    return { found: true, hops, paths: chosen, expanded: this.expanded };
  }

  private endpointOf(u: number): Endpoint {
    if (u === this.N) return this.from;
    if (u === this.N + 1) return this.to;
    return { kind: "player", idx: u };
  }
}
