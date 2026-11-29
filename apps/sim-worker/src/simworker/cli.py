"""`simworker catalog | build <momentId> | worker`."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys
import time

from . import db
from .config import load_settings
from .providers import metrica, pff, skillcorner, statsbomb
from .providers.base import SourceRecord

PROVIDERS = {"skillcorner": skillcorner, "metrica": metrica, "statsbomb": statsbomb, "pff": pff}


def cmd_catalog(providers: list[str], emit_all: bool = False) -> int:
    s = load_settings()
    log = logging.getLogger("simworker.catalog")
    log.info("DATA_DIR=%s", s.data_dir)
    records: list[SourceRecord] = []
    for name in providers:
        t = time.perf_counter()
        got = PROVIDERS[name].catalog(s)
        log.info(
            "%s: %d sources, %d moments (%.1f s)",
            name,
            len(got),
            sum(len(r.moments) for r in got),
            time.perf_counter() - t,
        )
        records.extend(got)
    conn = db.connect(s.database_url)
    try:
        res = db.write_catalog(conn, records, emit_all=emit_all)
    finally:
        conn.close()
    print(
        json.dumps({"sources": res.sources, "moments": res.moments_total, "new": res.moments_new, "linked": res.linked})
    )
    return 0


def cmd_build(moment_id: str) -> int:
    from .builder import Builder

    s = load_settings()
    t = time.perf_counter()
    out = Builder(s).run(moment_id)
    out["wallMs"] = round((time.perf_counter() - t) * 1000)
    print(json.dumps(out))
    return 0 if out.get("status") == "ready" else 1


def cmd_worker() -> int:
    from .worker import run_worker

    asyncio.run(run_worker(load_settings()))
    return 0


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format='{"t":"%(asctime)s","level":"%(levelname)s","msg":"%(message)s"}')
    p = argparse.ArgumentParser(prog="simworker")
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("catalog", help="download open datasets (cached) and write sim_sources + sim_moments")
    c.add_argument("--providers", default="skillcorner,metrica,statsbomb,pff")
    c.add_argument("--emit-all", action="store_true", help="re-emit ev:entity for every moment (search re-index)")
    b = sub.add_parser("build", help="build one clip synchronously (debugging)")
    b.add_argument("moment_id")
    sub.add_parser("worker", help="run the BullMQ consumer + health server")
    a = p.parse_args(argv)
    if a.cmd == "catalog":
        names = [n.strip() for n in a.providers.split(",") if n.strip()]
        unknown = [n for n in names if n not in PROVIDERS]
        if unknown:
            p.error(f"unknown providers: {unknown}")
        return cmd_catalog(names, a.emit_all)
    if a.cmd == "build":
        return cmd_build(a.moment_id)
    return cmd_worker()


if __name__ == "__main__":
    sys.exit(main())
