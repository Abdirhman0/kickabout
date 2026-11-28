"""StatsBomb Open Data 360 freeze frames (github.com/statsbomb/open-data).

Only `freeze_frame` moments: one static frame per shot that has a 360 frame. Coordinates are
120 x 80 yards, origin top-left, y down, and the acting team always attacks towards x = 120.
"""

from __future__ import annotations

import json
import logging
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np

from ..clip import MomentSpec, clip_document
from ..config import Settings
from ..download import fetch
from ..track import EntityMeta, Side, TeamMeta
from .base import AWAY_DEFAULT, HOME_DEFAULT, MomentRecord, SourceRecord

log = logging.getLogger("simworker.statsbomb")

PROVIDER = "statsbomb"
RAW = "https://raw.githubusercontent.com/statsbomb/open-data/master/data"
ATTRIBUTION = "Data: StatsBomb Open Data (360)"
LICENSE_NOTE = (
    "StatsBomb Open Data (github.com/statsbomb/open-data) - free for research/analysis; publications must "
    "state StatsBomb as the data source and use the StatsBomb logo (Media Pack)."
)


def root(s: Settings) -> Path:
    return s.data_dir / "statsbomb"


def _json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def ensure_match_files(s: Settings, match_id: str) -> dict[str, Path]:
    r = root(s)
    return {
        "events": fetch(f"{RAW}/events/{match_id}.json", r / "events" / f"{match_id}.json"),
        "three_sixty": fetch(f"{RAW}/three-sixty/{match_id}.json", r / "three-sixty" / f"{match_id}.json"),
        "lineups": fetch(f"{RAW}/lineups/{match_id}.json", r / "lineups" / f"{match_id}.json"),
    }


def ts_ms(ts: str) -> int:
    h, m, sec = ts.split(":")
    return round((int(h) * 3600 + int(m) * 60 + float(sec)) * 1000)


def to_metres(loc: list[float]) -> tuple[float, float]:
    return loc[0] / 120.0 * 105.0 - 52.5, 34.0 - loc[1] / 80.0 * 68.0


def lineup_index(lineups: list[dict[str, Any]]) -> dict[int, tuple[str, int | None]]:
    out: dict[int, tuple[str, int | None]] = {}
    for team in lineups:
        for p in team.get("lineup", []):
            name = p.get("player_nickname") or p.get("player_name") or ""
            out[int(p["player_id"])] = (str(name), p.get("jersey_number"))
    return out


def select_matches(s: Settings) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """(competition, match) pairs: the most recent N matches with 360 data per configured competition."""
    r = root(s)
    comps = _json(fetch(f"{RAW}/competitions.json", r / "competitions.json"))
    out: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for cid, sid in s.statsbomb_competitions:
        comp = next((c for c in comps if c["competition_id"] == cid and c["season_id"] == sid), None)
        if comp is None or not comp.get("match_available_360"):
            log.warning("statsbomb competition %s/%s has no 360 data; skipped", cid, sid)
            continue
        matches = _json(fetch(f"{RAW}/matches/{cid}/{sid}.json", r / "matches" / str(cid) / f"{sid}.json"))
        matches = [m for m in matches if m.get("match_status_360") == "available"]
        matches.sort(key=lambda m: (m["match_date"], m.get("kick_off") or ""), reverse=True)
        out.extend((comp, m) for m in matches[: s.statsbomb_matches_per_competition])
    return out


def catalog(s: Settings) -> list[SourceRecord]:
    records: list[SourceRecord] = []
    for comp, m in select_matches(s):
        mid = str(m["match_id"])
        f = ensure_match_files(s, mid)
        frames = {fr["event_uuid"] for fr in _json(f["three_sixty"])}
        names = lineup_index(_json(f["lineups"]))
        home = m["home_team"]["home_team_name"]
        away = m["away_team"]["away_team_name"]
        moments: list[MomentRecord] = []
        for ev in _json(f["events"]):
            if ev["type"]["name"] != "Shot" or ev["id"] not in frames:
                continue
            t = ts_ms(ev["timestamp"])
            pid = int((ev.get("player") or {}).get("id") or 0)
            pname = names.get(pid, ((ev.get("player") or {}).get("name") or "", None))[0]
            outcome = ((ev.get("shot") or {}).get("outcome") or {}).get("name") or ""
            label = f"{int(ev['minute']) + 1}' {pname}".strip()
            if outcome == "Goal":
                label += " - Goal"
            moments.append(
                MomentRecord(
                    kind="freeze_frame",
                    period=int(ev["period"]),
                    t_start_ms=t,
                    t_end_ms=t,
                    label=label,
                    team_side="home" if ev["team"]["name"] == home else "away",
                )
            )
        moments.sort(key=lambda x: (x.period, x.t_start_ms))
        for i, mo in enumerate(moments):
            mo.sort = i
        records.append(
            SourceRecord(
                provider=PROVIDER,
                provider_match_id=mid,
                title=f"{home} {m['home_score']}-{m['away_score']} {away} · {comp['competition_name']} {comp['season_name']}",
                home_name=home,
                away_name=away,
                match_date=date.fromisoformat(m["match_date"]),
                fps=1,
                has_events=True,
                license_note=LICENSE_NOTE,
                moments=moments,
            )
        )
    return records


def build_freeze(s: Settings, match_id: str, home: str, away: str, moment: MomentSpec, title: str) -> dict[str, Any]:
    f = ensure_match_files(s, match_id)
    events = _json(f["events"])
    ev = next(
        (
            e
            for e in events
            if e["type"]["name"] == "Shot"
            and int(e["period"]) == moment.period
            and ts_ms(e["timestamp"]) == moment.t_start_ms
        ),
        None,
    )
    if ev is None:
        raise ValueError(f"statsbomb shot not found for moment {moment.id}")
    frame = next((fr for fr in _json(f["three_sixty"]) if fr["event_uuid"] == ev["id"]), None)
    if frame is None:
        raise ValueError(f"no 360 frame for event {ev['id']}")
    names = lineup_index(_json(f["lineups"]))
    shooter_side: Side = "home" if ev["team"]["name"] == home else "away"
    other: Side = "away" if shooter_side == "home" else "home"
    flip = shooter_side == "away"  # acting team attacks +x; home must attack left -> right
    sign = -1.0 if flip else 1.0
    pid = int((ev.get("player") or {}).get("id") or 0)
    pname, pnum = names.get(pid, ((ev.get("player") or {}).get("name") or "", None))
    ents: list[EntityMeta] = [{"k": "ball"}]
    pts: list[tuple[float, float]] = [to_metres(ev["location"])]
    for p in frame["freeze_frame"]:
        e: EntityMeta = {"k": "p", "side": shooter_side if p["teammate"] else other}
        if p.get("actor"):
            e["name"] = pname
            if pnum is not None:
                e["num"] = int(pnum)
        elif p.get("keeper"):
            e["name"] = "GK"
        ents.append(e)
        pts.append(to_metres(p["location"]))
    arr = np.array(pts, dtype=np.float32).reshape(1, -1, 2) * sign
    teams: dict[str, TeamMeta] = {
        "home": {"name": home, "color": HOME_DEFAULT},
        "away": {"name": away, "color": AWAY_DEFAULT},
    }
    doc = clip_document(
        provider=PROVIDER,
        attribution=ATTRIBUTION,
        teams=teams,
        entities=ents,
        frames=arr.astype(np.float32),
        markers=[{"f": 0, "type": "freeze_frame", "label": f"Shot · {pnum}" if pnum is not None else "Shot"}],
        moment=moment,
        title=title,
        t0_ms=moment.t_start_ms,
        freeze=True,
    )
    va = frame.get("visible_area") or []
    poly = [to_metres([va[i], va[i + 1]]) for i in range(0, len(va) - 1, 2)]
    doc["visibleArea"] = [[round(x * sign, 2), round(y * sign, 2)] for x, y in poly]
    shot = ev.get("shot") or {}
    end = shot.get("end_location")
    if end:
        a = to_metres(ev["location"])
        b = to_metres(end[:2])
        doc["shot"] = {
            "from": [round(a[0] * sign, 2), round(a[1] * sign, 2)],
            "to": [round(b[0] * sign, 2), round(b[1] * sign, 2)],
            "outcome": (shot.get("outcome") or {}).get("name"),
            "xg": shot.get("statsbomb_xg"),
        }
    return doc
