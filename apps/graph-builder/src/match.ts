// Entity matching provider ↔ Wikidata (§8.3): name normalisation + trigram similarity (pg_trgm semantics).

/** Tokens removed during normalisation (already diacritic-free, lowercase). */
export const STOP_TOKENS = new Set(["fc", "cf", "sc", "ac", "afc", "sk", "club", "de", "futbol", "kulubu"]);

const SPECIAL: Record<string, string> = { ı: "i", ß: "ss", ø: "o", æ: "ae", œ: "oe", đ: "d", ł: "l", þ: "th", ð: "d", "&": " and " };

/** lowercase → strip diacritics → drop punctuation → remove stop tokens. "Galatasaray S.K." → "galatasaray". */
export function normalizeName(name: string): string {
  let s = name.toLowerCase();
  s = s.replace(/[ıßøæœđłþð&]/g, (c) => SPECIAL[c] ?? c);
  s = s.normalize("NFD").replace(/\p{M}+/gu, "");
  // "s.k." / "a.ş." style abbreviations collapse to one token before punctuation is removed
  s = s.replace(/\b(\p{L})\.(?=\p{L}\.)/gu, "$1").replace(/\./g, "");
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const tokens = s.split(/\s+/).filter((t) => t && !STOP_TOKENS.has(t));
  return tokens.join(" ");
}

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
  provider: "apifootball" | "footballdata";
  providerId: string;
  entityType: "team";
  /** Wikidata QID to link to, or null to force "no match". */
  wikidataQid: string | null;
  note?: string;
}
