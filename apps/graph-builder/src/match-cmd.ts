// `match` command: provider teams (live workstream, provider apifootball/footballdata) ↔ Wikidata teams (§8.3).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDb } from "@pw/db";
import { repoRoot, storage } from "@pw/runtime";
import { ALIASES_KEY } from "@pw/contracts";
import { type Candidate, type XrefOverride, bestMatch } from "./match.ts";

type Log = (msg: string, extra?: Record<string, unknown>) => void;

export const OVERRIDES_PATH = () => join(repoRoot(), "data", "seed", "xref_overrides.json");
export const REVIEW_PATH = () => join(repoRoot(), "docs", "xref_review.csv");

const csv = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function runMatch(opts: { log: Log; databaseUrl?: string; reviewPath?: string; overridesPath?: string; providerDb?: string; dryRun?: boolean }) {
  const { sql, close } = createDb(opts.databaseUrl, { max: 2 });
  // --provider-db: read provider teams from another database (e.g. the live workstream's) — implies a dry run
  const src = opts.providerDb ? createDb(opts.providerDb, { max: 1 }) : null;
  const psql = src?.sql ?? sql;
  const dryRun = opts.dryRun || !!src;
  const sample: Array<{ name: string; qid: string | null; candidate: string | null; score: number }> = [];
  try {
    const overrides: XrefOverride[] = existsSync(opts.overridesPath ?? OVERRIDES_PATH())
      ? (JSON.parse(readFileSync(opts.overridesPath ?? OVERRIDES_PATH(), "utf8")) as { overrides?: XrefOverride[] }).overrides ?? []
      : [];
    const aliasBuf = await storage.getBuffer(ALIASES_KEY).catch(() => null);
    const aliases: Record<string, string[]> = aliasBuf ? JSON.parse(aliasBuf.toString("utf8")) : {};

    // provider-sourced teams: rows without a Wikidata QID, identified by af_team_id or a provider xref
    const provider = await psql<{ id: string; name: string; country_id: string | null; iso2: string | null; provider: string; provider_id: string; venue_id: string | null }[]>`
      select t.id, t.name, t.country_id, (select iso2 from countries c where c.id = t.country_id) as iso2, coalesce(x.provider::text, 'apifootball') as provider,
        coalesce(x.provider_id, t.af_team_id::text) as provider_id, t.venue_id
      from teams t
      left join entity_xref x on x.entity_id = t.id and x.entity_type = 'team' and x.provider <> 'wikidata'
      where t.wikidata_qid is null and (t.af_team_id is not null or x.id is not null)`;
    const wd = await sql<{ id: string; qid: string; name: string; country_id: string | null; notability: number; venue_id: string | null }[]>`
      select id, wikidata_qid as qid, name, country_id, notability, venue_id from teams where wikidata_qid is not null`;
    const cands: Candidate[] = wd.map((t) => ({ id: t.id, qid: t.qid, name: t.name, aliases: aliases[t.qid] ?? [], countryId: t.country_id, notability: t.notability }));
    const byCountry = new Map<string | null, Candidate[]>();
    for (const c of cands) {
      const l = byCountry.get(c.countryId) ?? [];
      l.push(c);
      byCountry.set(c.countryId, l);
    }
    const venueByQid = new Map(wd.map((t) => [t.qid, t.venue_id]));
    const countryByIso = new Map((await sql<{ id: string; iso2: string }[]>`select id, iso2 from countries`).map((c) => [c.iso2, c.id]));
    const byQid = new Map(cands.map((c) => [c.qid, c]));

    const review: string[] = ["provider,provider_id,team_id,provider_name,candidate_qid,candidate_name,score"];
    let accepted = 0;
    let manual = 0;
    let rejected = 0;
    for (const p of provider) {
      const ov = overrides.find((o) => o.provider === p.provider && o.providerId === p.provider_id);
      let qid: string | null = null;
      let score = 0;
      let isManual = false;
      if (ov) {
        if (!ov.wikidataQid) {
          rejected++;
          continue;
        }
        qid = ov.wikidataQid;
        score = 1;
        isManual = true;
      } else {
        const countryId = p.iso2 ? (countryByIso.get(p.iso2) ?? null) : null;
        const pool = countryId ? (byCountry.get(countryId) ?? []) : cands;
        const r = bestMatch(p.name, countryId, pool);
        sample.push({ name: p.name, qid: r.decision === "accept" ? (r.candidate?.qid ?? null) : null, candidate: r.candidate?.name ?? null, score: r.score });
        if (r.decision === "review" && r.candidate) review.push([p.provider, p.provider_id, p.id, p.name, r.candidate.qid, r.candidate.name, r.score].map(csv).join(","));
        if (r.decision !== "accept" || !r.candidate) {
          rejected++;
          continue;
        }
        qid = r.candidate.qid;
        score = r.score;
      }
      if (!byQid.has(qid)) continue;
      if (dryRun) {
        if (isManual) manual++;
        else accepted++;
        continue;
      }
      await sql`
        insert into entity_xref (provider, provider_id, entity_type, entity_id, confidence, is_manual)
        values ('wikidata', ${qid}, 'team', ${p.id}, ${score}, ${isManual})
        on conflict (provider, provider_id, entity_type) do update set entity_id = excluded.entity_id, confidence = excluded.confidence, is_manual = excluded.is_manual
        where excluded.is_manual or excluded.confidence >= entity_xref.confidence`;
      // give the provider row the Wikidata venue so fixture geo (§8.3) resolves at venue/city precision
      const v = venueByQid.get(qid);
      if (v && !p.venue_id) await sql`update teams set venue_id = ${v} where id = ${p.id} and venue_id is null`;
      if (isManual) manual++;
      else accepted++;
    }
    writeFileSync(opts.reviewPath ?? REVIEW_PATH(), review.join("\n") + "\n");
    opts.log("match done", { dryRun, providerTeams: provider.length, accepted, manual, review: review.length - 1, rejected });
    if (dryRun) opts.log("match sample", { results: sample.map((x) => `${x.name} → ${x.candidate ?? "∅"} (${x.score})${x.qid ? "" : " [not accepted]"}`) });
    return { providerTeams: provider.length, accepted, manual, review: review.length - 1, rejected };
  } finally {
    await src?.close();
    await close();
  }
}
