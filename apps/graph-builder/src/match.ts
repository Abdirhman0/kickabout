// Entity matching provider ↔ Wikidata (§8.3): name normalisation + trigram similarity (pg_trgm semantics).

export { STOP_TOKENS, normalizeName } from "@pw/contracts";
import { normalizeName } from "@pw/contracts";

/** pg_trgm trigram set: each word padded with two leading and one trailing space. */
export function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of s.split(/\s+/).filter(Boolean)) {
    const p = `  ${w} `;
    for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  }
  return out;
}

/** pg_trgm similarity(): |A ∩ B| / |A ∪ B|. */
export function similarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

export const ACCEPT = 0.8;
export const REVIEW = 0.6;

export interface Candidate {
  id: string;
  qid: string;
  name: string;
  aliases: string[];
  countryId: string | null;
  notability: number;
}

export interface MatchResult {
  candidate: Candidate | null;
  score: number;
  decision: "accept" | "review" | "reject";
}

/** Best Wikidata candidate for a provider team name (same country when known). */
export function bestMatch(name: string, countryId: string | null, candidates: Candidate[]): MatchResult {
  const n = normalizeName(name);
  let best: Candidate | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    if (countryId && c.countryId && c.countryId !== countryId) continue;
    let score = 0;
    for (const label of [c.name, ...c.aliases]) {
      const s = n === normalizeName(label) ? 1 : similarity(n, normalizeName(label));
      if (s > score) score = s;
    }
    // ties → more notable club (first team over reserve/youth sides)
    if (score > bestScore || (score === bestScore && best && c.notability > best.notability)) {
      best = c;
      bestScore = score;
    }
  }
  const decision = bestScore >= ACCEPT ? "accept" : bestScore >= REVIEW ? "review" : "reject";
  return { candidate: best, score: Math.round(bestScore * 1000) / 1000, decision };
}

/** Override entry from data/seed/xref_overrides.json. */
export interface XrefOverride {
  provider: "apifootball" | "footballdata" | "statsbomb" | "skillcorner" | "metrica" | "pff";
  providerId: string;
  entityType: "team";
  /** Wikidata QID to link to, or null to force "no match". */
  wikidataQid: string | null;
  note?: string;
}
