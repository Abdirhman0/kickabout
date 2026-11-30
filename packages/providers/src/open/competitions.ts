import type { OpenProvider } from "../types.ts";

/**
 * Tracked competitions for the key-less sources (v2 Phase C). `providerId` = ESPN league slug or TheSportsDB league id.
 * `priority`: lower = listed first (Matches page grouping). Countries use the English names understood by geo.ts.
 * ESPN slugs verified on 2026-11-28/29 (HTTP 200); Gulf leagues not on ESPN come from TheSportsDB (ids verified via
 * search_all_leagues.php). Override with TRACKED_COMPETITIONS (comma-separated keys; `espn:<slug>` / `tsdb:<id>` add ad-hoc ones).
 */
export type TrackedCompetition = {
  key: string;
  provider: OpenProvider;
  providerId: string;
  name: string;
  country: string | null;
  priority: number;
  kind: "league" | "cup" | "international";
};

const espn = (providerId: string, name: string, country: string | null, priority: number, kind: TrackedCompetition["kind"] = "league"): TrackedCompetition => ({
  key: providerId, provider: "espn", providerId, name, country, priority, kind,
});
const tsdb = (key: string, providerId: string, name: string, country: string, priority: number, kind: TrackedCompetition["kind"] = "league"): TrackedCompetition => ({
  key, provider: "thesportsdb", providerId, name, country, priority, kind,
});

export const DEFAULT_COMPETITIONS: TrackedCompetition[] = [
  // UEFA + top Europe + Turkey + Gulf first
  espn("uefa.champions", "UEFA Champions League", null, 10, "international"),
  espn("eng.1", "Premier League", "England", 20),
  espn("esp.1", "LaLiga", "Spain", 21),
  espn("ita.1", "Serie A", "Italy", 22),
  espn("ger.1", "Bundesliga", "Germany", 23),
  espn("fra.1", "Ligue 1", "France", 24),
  espn("tur.1", "Süper Lig", "Turkey", 25),
  espn("ksa.1", "Saudi Pro League", "Saudi Arabia", 26),
  tsdb("kuw.1", "4823", "Kuwait Premier League", "Kuwait", 27),
  tsdb("qat.1", "4663", "Qatar Stars League", "Qatar", 28),
  tsdb("uae.1", "4678", "UAE Pro League", "United Arab Emirates", 29),
  espn("uefa.europa", "UEFA Europa League", null, 30, "international"),
  espn("uefa.europa.conf", "UEFA Conference League", null, 31, "international"),
  espn("afc.champions", "AFC Champions League Elite", null, 32, "international"),
  tsdb("kuw.emir_cup", "5190", "Kuwait Emir Cup", "Kuwait", 33, "cup"),
  tsdb("kuw.crown_prince_cup", "5189", "Kuwait Crown Prince Cup", "Kuwait", 34, "cup"),
  // South America + MLS + Asia
  espn("conmebol.libertadores", "Copa Libertadores", null, 40, "international"),
  espn("conmebol.sudamericana", "Copa Sudamericana", null, 41, "international"),
  espn("bra.1", "Brasileirão Série A", "Brazil", 42),
  espn("arg.1", "Liga Profesional", "Argentina", 43),
  espn("usa.1", "MLS", "USA", 44),
  espn("mex.1", "Liga MX", "Mexico", 45),
  espn("jpn.1", "J1 League", "Japan", 46),
  // more Europe
  espn("ned.1", "Eredivisie", "Netherlands", 50),
  espn("por.1", "Primeira Liga", "Portugal", 51),
  espn("bel.1", "Belgian Pro League", "Belgium", 52),
  espn("sco.1", "Scottish Premiership", "Scotland", 53),
  espn("eng.2", "Championship", "England", 54),
  espn("esp.2", "LaLiga 2", "Spain", 55),
  espn("ita.2", "Serie B", "Italy", 56),
  espn("ger.2", "2. Bundesliga", "Germany", 57),
  espn("fra.2", "Ligue 2", "France", 58),
  espn("tur.2", "1. Lig", "Turkey", 59),
  espn("gre.1", "Greek Super League", "Greece", 60),
  espn("aut.1", "Austrian Bundesliga", "Austria", 61),
  espn("sui.1", "Swiss Super League", "Switzerland", 62),
  espn("den.1", "Danish Superliga", "Denmark", 63),
  espn("swe.1", "Allsvenskan", "Sweden", 64),
  espn("nor.1", "Eliteserien", "Norway", 65),
  espn("rus.1", "Russian Premier League", "Russia", 66),
  espn("ned.2", "Eerste Divisie", "Netherlands", 67),
  espn("eng.3", "League One", "England", 68),
  // domestic cups
  espn("eng.fa", "FA Cup", "England", 70, "cup"),
  espn("eng.league_cup", "Carabao Cup", "England", 71, "cup"),
  espn("esp.copa_del_rey", "Copa del Rey", "Spain", 72, "cup"),
  espn("ita.coppa_italia", "Coppa Italia", "Italy", 73, "cup"),
  espn("ger.dfb_pokal", "DFB-Pokal", "Germany", 74, "cup"),
  espn("fra.coupe_de_france", "Coupe de France", "France", 75, "cup"),
  // rest of the world
  espn("col.1", "Primera A", "Colombia", 80),
  espn("chi.1", "Primera División", "Chile", 81),
  espn("ecu.1", "LigaPro", "Ecuador", 82),
  espn("aus.1", "A-League Men", "Australia", 83),
  espn("chn.1", "Chinese Super League", "China", 84),
  espn("rsa.1", "South African Premiership", "South Africa", 85),
  espn("ind.1", "Indian Super League", "India", 86),
  espn("caf.champions", "CAF Champions League", null, 87, "international"),
  espn("concacaf.champions", "Concacaf Champions Cup", null, 88, "international"),
  // national teams
  espn("fifa.friendly", "International Friendly", null, 90, "international"),
  espn("uefa.nations", "UEFA Nations League", null, 91, "international"),
  espn("fifa.worldq.uefa", "World Cup Qualifying — UEFA", null, 92, "international"),
  espn("fifa.worldq.afc", "World Cup Qualifying — AFC", null, 93, "international"),
];

/** TRACKED_COMPETITIONS="eng.1,kuw.1,espn:eng.4,tsdb:4668" → subset/extension of the defaults (empty = all defaults). */
export function competitionsFromEnv(e: NodeJS.ProcessEnv = process.env): TrackedCompetition[] {
  const raw = (e.TRACKED_COMPETITIONS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!raw.length) return DEFAULT_COMPETITIONS;
  const byKey = new Map(DEFAULT_COMPETITIONS.map((c) => [c.key, c]));
  const out: TrackedCompetition[] = [];
  raw.forEach((k, i) => {
    const known = byKey.get(k);
    if (known) out.push(known);
    else if (k.startsWith("espn:")) out.push(espn(k.slice(5), k.slice(5), null, 100 + i));
    else if (k.startsWith("tsdb:")) out.push(tsdb(`tsdb.${k.slice(5)}`, k.slice(5), `TheSportsDB league ${k.slice(5)}`, "", 100 + i));
  });
  return out;
}
