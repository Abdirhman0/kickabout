"""Provider-neutral tracking container + on-disk cache.

Coordinates are metres on a 105 x 68 pitch, origin at the centre spot, x to the right, y up,
exactly as the provider oriented them (no flip yet: `clip.orient` handles direction per period).
Missing samples are NaN.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, TypedDict

import numpy as np
import numpy.typing as npt

Side = Literal["home", "away"]
F32 = npt.NDArray[np.float32]
I64 = npt.NDArray[np.int64]
I16 = npt.NDArray[np.int16]

PITCH_L = 105.0
PITCH_W = 68.0


class EntityMeta(TypedDict, total=False):
    k: Literal["ball", "p"]
    side: Side
    num: int
    name: str


class TeamMeta(TypedDict):
    name: str
    color: str


@dataclass
class Track:
    provider: str
    attribution: str
    fps: float
    t_ms: I64  # (F,) provider stream time of every frame
    period: I16  # (F,) period id per frame (0 = unknown / dead time)
    pos: F32  # (F, E, 2)
    entities: list[EntityMeta]  # entity 0 is always the ball
    teams: dict[Side, TeamMeta]

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        meta = json.dumps(
            {
                "provider": self.provider,
                "attribution": self.attribution,
                "fps": self.fps,
                "entities": self.entities,
                "teams": self.teams,
            }
        )
        tmp = path.with_name(path.name + ".tmp.npz")
        np.savez_compressed(tmp, t_ms=self.t_ms, period=self.period, pos=self.pos, meta=np.array(meta))
        tmp.replace(path)

    @staticmethod
    def load(path: Path) -> Track:
        with np.load(path, allow_pickle=False) as z:
            meta = json.loads(str(z["meta"]))
            return Track(
                provider=meta["provider"],
                attribution=meta["attribution"],
                fps=float(meta["fps"]),
                t_ms=z["t_ms"].astype(np.int64),
                period=z["period"].astype(np.int16),
                pos=z["pos"].astype(np.float32),
                entities=meta["entities"],
                teams=meta["teams"],
            )


def home_attacks_right(track: Track, period: int) -> bool:
    """Infer attacking direction from data: at the start of a period each team stands in its own half.

    Uses the mean x of home outfield samples over the first 10 s of the period (robust to provider
    metadata differences). Home defending the left half => attacking left -> right.
    """
    idx = np.nonzero(track.period == period)[0]
    if idx.size == 0:
        return True
    n = max(1, int(track.fps * 10))
    window = track.pos[idx[:n]]
    home = [i for i, e in enumerate(track.entities) if e.get("k") == "p" and e.get("side") == "home"]
    away = [i for i, e in enumerate(track.entities) if e.get("k") == "p" and e.get("side") == "away"]
    hx = window[:, home, 0] if home else np.empty((0,), dtype=np.float32)
    ax = window[:, away, 0] if away else np.empty((0,), dtype=np.float32)
    hm = float(np.nanmean(hx)) if hx.size and np.isfinite(hx).any() else 0.0
    am = float(np.nanmean(ax)) if ax.size and np.isfinite(ax).any() else 0.0
    return hm <= am


def cache_path(cache_dir: Path, provider: str, match_id: str) -> Path:
    return cache_dir / "tracks" / f"{provider}_{match_id}.npz"
