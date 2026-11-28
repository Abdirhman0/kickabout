"""PFF FC World Cup 2022 broadcast tracking (optional, manual download into DATA_DIR/pff/).

Expected layout (as distributed by PFF FC):
  DATA_DIR/pff/metadata/{gameId}.json, DATA_DIR/pff/rosters/{gameId}.json,
  DATA_DIR/pff/tracking/{gameId}.jsonl.bz2 (or .jsonl)
When the folder is empty the provider is skipped silently. Untested against real files
(dataset not available in this environment) - see docs/DECISIONS.md.
"""

from __future__ import annotations

import bz2
import json
import logging
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np

from ..clip import window_for_event
from ..config import Settings
from ..track import EntityMeta, Side, TeamMeta, Track, cache_path
from .base import AWAY_DEFAULT, HOME_DEFAULT, MomentRecord, SourceRecord, minute_label

log = logging.getLogger("simworker.pff")
PROVIDER = "pff"
ATTRIBUTION = "Data: PFF FC"
LICENSE_NOTE = "PFF FC World Cup 2022 data - terms accepted on request (manual download); showcase use only."


def root(s: Settings) -> Path:
    return s.data_dir / "pff"


def available(s: Settings) -> bool:
    r = root(s)
    return r.is_dir() and any(p.is_file() for p in r.rglob("*"))


def _tracking_file(s: Settings, gid: str) -> Path | None:
    for name in (f"{gid}.jsonl.bz2", f"{gid}.jsonl"):
        p = root(s) / "tracking" / name
        if p.is_file():
            return p
    return None


def _lines(p: Path) -> Iterator[dict[str, Any]]:
    opener = bz2.open if p.suffix == ".bz2" else open
    with opener(p, "rt", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def build_track(s: Settings, gid: str) -> Track:
    from kloppy import pff

    tf = _tracking_file(s, gid)
    if tf is None:
        raise FileNotFoundError(f"PFF tracking for {gid} missing")
    ds = pff.load_tracking(
        meta_data=str(root(s) / "metadata" / f"{gid}.json"),
        roster_meta_data=str(root(s) / "rosters" / f"{gid}.json"),
        raw_data=str(tf),
        coordinates="pff",
    )
    meta = ds.metadata
    ents: list[EntityMeta] = [{"k": "ball"}]
    index: dict[str, int] = {}
    names: list[str] = []
    for ti, team in enumerate(meta.teams[:2]):
        side: Side = "home" if ti == 0 else "away"
        names.append(str(team.name))
        for p in team.players:
            e: EntityMeta = {"k": "p", "side": side, "name": str(p.name or "")}
            if p.jersey_no is not None:
                e["num"] = int(p.jersey_no)
            index[str(p.player_id)] = len(ents)
            ents.append(e)
    n = len(ds.frames)
    pos = np.full((n, len(ents), 2), np.nan, dtype=np.float32)
    t_ms = np.zeros(n, dtype=np.int64)
    period = np.zeros(n, dtype=np.int16)
    fps = float(meta.frame_rate or 30)
    for i, fr in enumerate(ds.frames):
        t_ms[i] = round(int(fr.frame_id) * 1000 / fps)
        period[i] = int(fr.period.id) if fr.period is not None else 0
        b = fr.ball_coordinates
        if b is not None and b.x == b.x:
            pos[i, 0] = (b.x, b.y)  # PFF coordinates are centred metres
        for player, pdata in fr.players_data.items():
            j = index.get(str(player.player_id))
            c = pdata.coordinates
            if j is not None and c is not None and c.x == c.x:
                pos[i, j] = (c.x, c.y)
    teams: dict[Side, TeamMeta] = {
        "home": {"name": names[0] if names else "Home", "color": HOME_DEFAULT},
        "away": {"name": names[1] if len(names) > 1 else "Away", "color": AWAY_DEFAULT},
    }
    return Track(PROVIDER, ATTRIBUTION, fps, t_ms, period, pos, ents, teams)


def load_track(s: Settings, gid: str) -> Track:
    p = cache_path(s.cache_dir, PROVIDER, gid)
    if p.is_file():
        return Track.load(p)
    t = build_track(s, gid)
    t.save(p)
    return t


def catalog(s: Settings) -> list[SourceRecord]:
    if not available(s):
        log.info("PFF: no files in %s - skipped", root(s))
        return []
    out: list[SourceRecord] = []
    for meta_file in sorted((root(s) / "metadata").glob("*.json")):
        gid = meta_file.stem
        tf = _tracking_file(s, gid)
        if tf is None:
            continue
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            meta = meta[0] if isinstance(meta, list) else meta
            home = str((meta.get("homeTeam") or {}).get("name") or "Home")
            away = str((meta.get("awayTeam") or {}).get("name") or "Away")
            fps = float(meta.get("fps") or 30)
            moments: list[MomentRecord] = []
            for fr in _lines(tf):
                pe = fr.get("possession_event") or {}
                if pe.get("possession_event_type") != "SH":
                    continue
                per = int(fr.get("period") or 1)
                ev_ms = round(int(fr["frame_num"]) * 1000 / fps)
                a, b = window_for_event(ev_ms)
                moments.append(
                    MomentRecord(
                        "shot", per, a, b, minute_label(int(float(fr.get("periodElapsedTime") or 0) * 1000), per, None)
                    )
                )
            for i, m in enumerate(moments):
                m.sort = i
            load_track(s, gid)
            out.append(
                SourceRecord(
                    PROVIDER, gid, f"{home} - {away}", home, away, None, round(fps), True, LICENSE_NOTE, moments
                )
            )
        except Exception as e:
            log.warning("PFF game %s skipped: %s", gid, e)
    return out
