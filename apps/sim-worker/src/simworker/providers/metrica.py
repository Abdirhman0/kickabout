"""Metrica Sports sample-data (github.com/metrica-sports/sample-data), games 1-3, 25 fps.

Tracking is parsed with kloppy (CSV for games 1-2, EPTS for game 3) and converted once into a
compact track cache. Events are read directly: games 1-2 ship CSV events, game 3 Metrica JSON.
Moments: `SHOT` events; `goal` when a subtype contains `GOAL`.
"""

from __future__ import annotations

import csv
import json
import logging
import re
from pathlib import Path
from typing import Any

import numpy as np

from ..clip import window_for_event
from ..config import Settings
from ..download import fetch
from ..track import EntityMeta, Side, TeamMeta, Track, cache_path
from .base import AWAY_DEFAULT, HOME_DEFAULT, MomentRecord, SourceRecord

log = logging.getLogger("simworker.metrica")

PROVIDER = "metrica"
RAW = "https://raw.githubusercontent.com/metrica-sports/sample-data/master/data"
ATTRIBUTION = "Data: Metrica Sports sample data"
LICENSE_NOTE = (
    "Metrica Sports sample-data (github.com/metrica-sports/sample-data). No LICENSE file; README 'Legal stuff': "
    "be responsible with the data and acknowledge the source for public use. Anonymized teams and players."
)
FPS = 25
FRAME_MS = 1000 // FPS


def files_for(game: str) -> dict[str, str]:
    g = f"Sample_Game_{game}"
    if game in ("1", "2"):
        return {
            "home": f"{g}/{g}_RawTrackingData_Home_Team.csv",
            "away": f"{g}/{g}_RawTrackingData_Away_Team.csv",
            "events": f"{g}/{g}_RawEventsData.csv",
        }
    return {"tracking": f"{g}/{g}_tracking.txt", "meta": f"{g}/{g}_metadata.xml", "events": f"{g}/{g}_events.json"}


def ensure_files(s: Settings, game: str) -> dict[str, Path]:
    root = s.data_dir / "metrica"
    return {k: fetch(f"{RAW}/{rel}", root / rel) for k, rel in files_for(game).items()}


def _num(name: str | None) -> int | None:
    m = re.search(r"(\d+)", name or "")
    return int(m.group(1)) if m else None


def build_track(s: Settings, game: str) -> Track:
    from kloppy import metrica  # heavy import, only when building caches

    f = ensure_files(s, game)
    if "home" in f:
        ds = metrica.load_tracking_csv(home_data=str(f["home"]), away_data=str(f["away"]), coordinates="metrica")
    else:
        ds = metrica.load_tracking_epts(meta_data=str(f["meta"]), raw_data=str(f["tracking"]), coordinates="metrica")
    meta = ds.metadata
    ents: list[EntityMeta] = [{"k": "ball"}]
    index: dict[str, int] = {}
    team_names: list[str] = []
    for ti, team in enumerate(meta.teams[:2]):
        side: Side = "home" if ti == 0 else "away"
        team_names.append(str(team.name or side.title()))
        for p in sorted(team.players, key=lambda p: int(p.jersey_no or 99)):
            e: EntityMeta = {"k": "p", "side": side, "name": str(p.name or f"Player {p.jersey_no}")}
            if p.jersey_no is not None:
                e["num"] = int(p.jersey_no)
            index[str(p.player_id)] = len(ents)
            ents.append(e)
    n = len(ds.frames)
    pos = np.full((n, len(ents), 2), np.nan, dtype=np.float32)
    t_ms = np.zeros(n, dtype=np.int64)
    period = np.zeros(n, dtype=np.int16)
    for i, fr in enumerate(ds.frames):
        t_ms[i] = int(fr.frame_id) * FRAME_MS
        period[i] = int(fr.period.id) if fr.period is not None else 0
        b = fr.ball_coordinates
        if b is not None and b.x == b.x and b.y == b.y:
            pos[i, 0] = ((b.x - 0.5) * 105.0, (0.5 - b.y) * 68.0)
        for player, pdata in fr.players_data.items():
            j = index.get(str(player.player_id))
            c = pdata.coordinates
            if j is not None and c is not None and c.x == c.x:
                pos[i, j] = ((c.x - 0.5) * 105.0, (0.5 - c.y) * 68.0)
    label = "Home" if game in ("1", "2") else team_names[0]
    teams: dict[Side, TeamMeta] = {
        "home": {"name": team_names[0] if team_names else label, "color": HOME_DEFAULT},
        "away": {"name": team_names[1] if len(team_names) > 1 else "Away", "color": AWAY_DEFAULT},
    }
    order = np.argsort(t_ms, kind="stable")
    return Track(PROVIDER, ATTRIBUTION, float(FPS), t_ms[order], period[order], pos[order], ents, teams)


def load_track(s: Settings, game: str) -> Track:
    p = cache_path(s.cache_dir, PROVIDER, game)
    if p.is_file():
        return Track.load(p)
    t = build_track(s, game)
    t.save(p)
    return t


def _shots_csv(path: Path) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    with path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if r["Type"] != "SHOT":
                continue
            out.append(
                {
                    "frame": int(r["Start Frame"]),
                    "time_s": float(r["Start Time [s]"]),
                    "period": int(r["Period"]),
                    "side": "home" if r["Team"].strip().lower() == "home" else "away",
                    "goal": "GOAL" in (r["Subtype"] or "").upper(),
                    "player": r["From"],
                }
            )
    return out


def _shots_json(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    out: list[dict[str, Any]] = []
    for e in data.get("data", []):
        if (e.get("type") or {}).get("name") != "SHOT":
            continue
        subs = e.get("subtypes") or []
        if isinstance(subs, dict):
            subs = [subs]
        out.append(
            {
                "frame": int(e["start"]["frame"]),
                "time_s": float(e["start"]["time"]),
                "period": int(e["period"]),
                "side": "home" if (e.get("team") or {}).get("name") == "Team A" else "away",
                "goal": any("GOAL" in str(sub.get("name", "")).upper() for sub in subs),
                "player": (e.get("from") or {}).get("name"),
            }
        )
    return out


def moments(events: Path) -> list[MomentRecord]:
    shots = _shots_csv(events) if events.suffix == ".csv" else _shots_json(events)
    out: list[MomentRecord] = []
    for sh in shots:
        a, b = window_for_event(sh["frame"] * FRAME_MS)
        player = sh["player"] or ""
        num = _num(player)
        pretty = f"Player {num}" if num is not None else player
        out.append(
            MomentRecord(
                kind="goal" if sh["goal"] else "shot",
                period=sh["period"],
                t_start_ms=a,
                t_end_ms=b,
                label=f"{int(sh['time_s'] // 60) + 1}' {pretty}".strip(),
                team_side=sh["side"],
            )
        )
    out.sort(key=lambda m: (m.period, m.t_start_ms))
    for i, m in enumerate(out):
        m.sort = i
    return out


def catalog(s: Settings) -> list[SourceRecord]:
    records: list[SourceRecord] = []
    for game in s.metrica_games:
        if game not in ("1", "2", "3"):
            log.warning("unknown metrica game %s", game)
            continue
        f = ensure_files(s, game)
        track = load_track(s, game)
        home, away = track.teams["home"]["name"], track.teams["away"]["name"]
        records.append(
            SourceRecord(
                provider=PROVIDER,
                provider_match_id=f"sample-game-{game}",
                title=f"Metrica Sample Game {game}",
                home_name=f"{home}" if game == "3" else "Home",
                away_name=f"{away}" if game == "3" else "Away",
                match_date=None,
                fps=FPS,
                has_events=True,
                license_note=LICENSE_NOTE,
                moments=moments(f["events"]),
            )
        )
    return records


def game_of(provider_match_id: str) -> str:
    return provider_match_id.rsplit("-", 1)[-1]
