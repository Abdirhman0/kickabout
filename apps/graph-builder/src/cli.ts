// Wikidata ETL → Postgres → layout → binary graph artifacts in MinIO (§10).
//   fetch   [--countries=TR,GB] [--limit=N]   download raw SPARQL results into ${DATA_DIR}/wikidata (cached)
//   load    [--countries=..]                    upsert cached results into Postgres (keyed by wikidata_qid)
//   match                                       provider teams ↔ Wikidata teams (§8.3) → entity_xref + docs/xref_review.csv
//   layout                                      world tier selection + ForceAtlas2 + binary export to MinIO graph/world/*
//   all                                         fetch → load → match → layout
//   status                                      counts per table + cache size
import { logger } from "@pw/runtime";

const log = logger("graph-builder");
const [cmd = "help", ...rest] = process.argv.slice(2);
const flags = Object.fromEntries(
  rest.filter((a) => a.startsWith("--")).map((a) => {
    const [k, v = "true"] = a.slice(2).split("=");
    return [k!, v];
  }),
);
const list = (v: string | undefined) => (v ? v.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) : undefined);
const info = (msg: string, extra?: Record<string, unknown>) => log.info(msg, extra);

async function main() {
  switch (cmd) {
    case "fetch": {
      const { fetchAll } = await import("./fetch.ts");
      const r = await fetchAll({ only: list(flags.countries), limit: flags.limit ? Number(flags.limit) : undefined, log: info });
      info("fetch finished", { countries: r.done.length, ...r.stats });
      break;
    }
    case "load": {
      const { runLoad } = await import("./load.ts");
      await runLoad({ only: list(flags.countries), log: info });
      break;
    }
    case "match": {
      const { runMatch } = await import("./match-cmd.ts");
      await runMatch({ log: info, providerDb: flags["provider-db"], dryRun: flags["dry-run"] === "true" });
      break;
    }
    case "layout": {
      const { runLayout } = await import("./build.ts");
      await runLayout({ log: info, iterations: flags.iterations ? Number(flags.iterations) : undefined });
      break;
    }
    case "all": {
      const { fetchAll } = await import("./fetch.ts");
      const { runLoad } = await import("./load.ts");
      const { runMatch } = await import("./match-cmd.ts");
      const { runLayout } = await import("./build.ts");
      const only = list(flags.countries);
      const limit = flags.limit ? Number(flags.limit) : undefined;
      if (flags["skip-fetch"] !== "true") await fetchAll({ only, limit, log: info });
      await runLoad({ only, log: info });
      await runMatch({ log: info });
      await runLayout({ log: info });
      break;
    }
    case "status": {
      const { runStatus } = await import("./load.ts");
      await runStatus(info);
      break;
    }
    default:
      console.log("usage: graph-builder <fetch|load|match|layout|all|status> [--countries=TR,GB] [--limit=N]");
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    log.error("failed", { error: (e as Error).stack ?? String(e) });
    process.exit(1);
  },
);
