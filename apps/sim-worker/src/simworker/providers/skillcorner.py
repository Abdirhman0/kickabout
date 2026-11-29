"""SkillCorner Open Data (github.com/SkillCorner/opendata, MIT, credit requested).

Event mapping (dynamic_events.csv, inspected 2026-11-28 — see docs/DECISIONS.md):
  * `event_type == "player_possession"` and `end_type == "shot"`  -> `shot` (event time = frame_end)
  * same, and `lead_to_goal == "True"`                            -> `goal`
  * there is no dedicated chance type; `chance` is not generated.
If a match yields no shot rows, fall back to `highlight` windows (top 8 by peak ball speed in a final third).
"""

from __future__ import annotations

import csv
import json
import logging
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np

from ..clip import highlight_windows, window_for_event
from ..config import Settings
from ..download import fetch
from ..track import EntityMeta, Side, TeamMeta, Track, cache_path
from .base import MomentRecord, SourceRecord, minute_label

log = logging.getLogger("simworker.skillcorner")

PROVIDER = "skillcorner"
RAW = "https://raw.githubusercontent.com/SkillCorner/opendata/master/data"
LFS = "https://media.githubusercontent.com/media/SkillCorner/opendata/master/data"
ATTRIBUTION = "Data: SkillCorner Open Data"
LICENSE_NOTE = "SkillCorner Open Data (github.com/SkillCorner/opendata) - MIT License; SkillCorner asks to be credited."
FPS = 10


def match_dir(s: Settings, mid: str) -> Path:
    return s.data_dir / "skillcorner" / mid


def ensure_files(s: Settings, mid: str, *, tracking: bool = True) -> dict[str, Path]:
    d = match_dir(s, mid)
    files = {
        "match": fetch(f"{RAW}/matches/{mid}/{mid}_match.json", d / f"{mid}_match.json"),
        "events": fetch(f"{RAW}/matches/{mid}/{mid}_dynamic_events.csv", d / f"{mid}_dynamic_events.csv"),
    }
    if tracking:
        # Tracking is stored in Git LFS: raw.githubusercontent serves only the pointer.
        files["tracking"] = fetch(
            f"{LFS}/matches/{mid}/{mid}_tracking_extrapolated.jsonl", d / f"{mid}_tracking_extrapolated.jsonl"
        )
    return files


def _jersey(color: Any, default: str) -> str:
    return color if isinstance(color, str) and color.startswith("#") and len(color) == 7 else default


def read_match(path: Path) -> dict[str, Any]:
    out: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return out


def entities_and_teams(meta: dict[str, Any]) -> tuple[list[EntityMeta], dict[int, int], dict[Side, TeamMeta]]:
    home_id = int(meta["home_team"]["id"])
    ents: list[EntityMeta] = [{"k": "ball"}]
    index: dict[int, int] = {}
    players = sorted(
        meta["players"], key=lambda p: (0 if int(p["team_id"]) == home_id else 1, int(p.get("number") or 99))
    )
    for p in players:
        side: Side = "home" if int(p["team_id"]) == home_id else "away"
        e: EntityMeta = {"k": "p", "side": side, "name": str(p.get("short_name") or p.get("last_name") or "")}
        if p.get("number") is not None:
            e["num"] = int(p["number"])
        index[int(p["id"])] = len(ents)
        ents.append(e)
    teams: dict[Side, TeamMeta] = {
        "home": {
            "name": str(meta["home_team"].get("short_name") or meta["home_team"]["name"]),
            "color": _jersey((meta.get("home_team_kit") or {}).get("jersey_color"), "#7AB8FF"),
        },
        "away": {
            "name": str(meta["away_team"].get("short_name") or meta["away_team"]["name"]),
            "color": _jersey((meta.get("away_team_kit") or {}).get("jersey_color"), "#F2A93B"),
        },
    }
    return ents, index, teams


def build_track(s: Settings, mid: str) -> Track:
    files = ensure_files(s, mid)
    meta = read_match(files["match"])
    ents, index, teams = entities_and_teams(meta)
    lines = files["tracking"].read_bytes().splitlines()
    n = len(lines)
    pos = np.full((n, len(ents), 2), np.nan, dtype=np.float32)
    period = np.zeros(n, dtype=np.int16)
    t_ms = np.zeros(n, dtype=np.int64)
    for i, raw in enumerate(lines):
        if not raw:
            continue
        fr = json.loads(raw)
        f = int(fr["frame"])
        t_ms[i] = f * (1000 // FPS)
        period[i] = int(fr["period"] or 0)
        b = fr.get("ball_data") or {}
        if b.get("x") is not None and b.get("y") is not None:
            pos[i, 0] = (b["x"], b["y"])
        for p in fr.get("player_data") or []:
            j = index.get(int(p["player_id"]))
            if j is not None and p.get("x") is not None:
                pos[i, j] = (p["x"], p["y"])
    order = np.argsort(t_ms, kind="stable")
    return Track(
        provider=PROVIDER,
        attribution=ATTRIBUTION,
        fps=float(FPS),
        t_ms=t_ms[order],
        period=period[order],
        pos=pos[order],
        entities=ents,
        teams=teams,
    )


def load_track(s: Settings, mid: str) -> Track:
    p = cache_path(s.cache_dir, PROVIDER, mid)
    if p.is_file():
        return Track.load(p)
    t = build_track(s, mid)
    t.save(p)
    return t


def _period_start_frames(meta: dict[str, Any]) -> dict[int, int]:
    return {int(p["period"]): int(p["start_frame"]) for p in meta.get("match_periods") or []}


def moments_from_events(events_csv: Path, meta: dict[str, Any]) -> list[MomentRecord]:
    home_id = int(meta["home_team"]["id"])
    starts = _period_start_frames(meta)
    out: list[MomentRecord] = []
    with events_csv.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            if row.get("event_type") != "player_possession" or row.get("end_type") != "shot":
                continue
            frame = int(row["frame_end"] or row["frame_start"])
            per = int(row["period"])
            ev_ms = frame * (1000 // FPS)
            a, b = window_for_event(ev_ms)
            goal = row.get("lead_to_goal") == "True"
            side = "home" if int(row["team_id"] or 0) == home_id else "away"
            in_period_ms = (frame - starts.get(per, frame)) * (1000 // FPS)
            out.append(
                MomentRecord(
                    kind="goal" if goal else "shot",
                    period=per,
                    t_start_ms=a,
                    t_end_ms=b,
                    label=minute_label(in_period_ms, per, row.get("player_name") or None),
                    team_side=side,
                )
            )
    return out


def highlight_moments(track: Track, meta: dict[str, Any]) -> list[MomentRecord]:
    starts = _period_start_frames(meta)
    out: list[MomentRecord] = []
    for per in sorted({int(p) for p in np.unique(track.period) if int(p) > 0}):
        for a, b, _speed in highlight_windows(track, per, count=8):
            in_ms = (a + b) // 2 - starts.get(per, 0) * (1000 // FPS)
            out.append(MomentRecord("highlight", per, a, b, minute_label(max(0, in_ms), per, None)))
    out.sort(key=lambda m: (m.period, m.t_start_ms))
    return out[:8] if len(out) > 8 else out


def catalog(s: Settings) -> list[SourceRecord]:
    root = s.data_dir / "skillcorner"
    matches_json = fetch(f"{RAW}/matches.json", root / "matches.json")
    listing = {str(m["id"]): m for m in json.loads(matches_json.read_text(encoding="utf-8"))}
    records: list[SourceRecord] = []
    for mid in s.skillcorner_matches:
        if mid not in listing:
            log.warning("skillcorner match %s not in matches.json; skipped", mid)
            continue
        files = ensure_files(s, mid)
        meta = read_match(files["match"])
        moments = moments_from_events(files["events"], meta)
        track = load_track(s, mid)  # builds the per-match track cache (fast clip builds later)
        if not moments:
            moments = highlight_moments(track, meta)
        for i, m in enumerate(sorted(moments, key=lambda m: (m.period, m.t_start_ms))):
            m.sort = i
        home = meta["home_team"].get("short_name") or meta["home_team"]["name"]
        away = meta["away_team"].get("short_name") or meta["away_team"]["name"]
        dt = str(meta.get("date_time") or "")[:10]
        score = f"{meta.get('home_team_score', '')}-{meta.get('away_team_score', '')}"
        records.append(
            SourceRecord(
                provider=PROVIDER,
                provider_match_id=mid,
                title=f"{home} {score} {away}",
                home_name=str(home),
                away_name=str(away),
                match_date=date.fromisoformat(dt) if dt else None,
                fps=FPS,
                has_events=True,
                license_note=LICENSE_NOTE,
                moments=moments,
            )
        )
    return records
