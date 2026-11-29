"""Clip builder (PLAN section 9.2): window -> orient -> resample 25 fps -> smooth -> encode."""

from __future__ import annotations

import base64
import gzip
import json
from dataclasses import dataclass
from typing import Any, Literal, TypedDict

import numpy as np

from .track import F32, I64, PITCH_L, PITCH_W, EntityMeta, TeamMeta, Track, home_attacks_right

OUT_FPS = 25
MISSING = -32768
PAD_BEFORE_MS = 2000
PAD_AFTER_MS = 1000
EVENT_BEFORE_MS = 12000
EVENT_AFTER_MS = 4000
SMOOTH_WINDOW = 5

MomentKind = Literal["goal", "shot", "chance", "highlight", "freeze_frame"]


class Marker(TypedDict, total=False):
    f: int
    type: str
    label: str
    num: int


@dataclass(frozen=True)
class MomentSpec:
    id: str
    kind: MomentKind
    period: int
    t_start_ms: int
    t_end_ms: int
    label: str
    team_side: str = "none"
    num: int | None = None

    @property
    def event_ms(self) -> int:
        """Moment anchor: shot/goal/chance windows are event -12 s .. +4 s; highlights are centred."""
        if self.kind in ("goal", "shot", "chance"):
            return self.t_end_ms - EVENT_AFTER_MS
        return (self.t_start_ms + self.t_end_ms) // 2


def window_for_event(event_ms: int) -> tuple[int, int]:
    return event_ms - EVENT_BEFORE_MS, event_ms + EVENT_AFTER_MS


# ── geometry ────────────────────────────────────────────────────────────────
def orient(pos: F32, flip: bool) -> F32:
    """Rotate 180 degrees about the centre spot when the home team attacks right -> left."""
    if not flip:
        return pos
    out: F32 = (-pos).astype(np.float32)
    return out


def normalize_unit(x: F32, y: F32, *, y_down: bool = True) -> F32:
    """Unit pitch coordinates (0..1, origin top-left when y_down) -> centred metres, y up."""
    mx = (x - 0.5) * PITCH_L
    my = (0.5 - y) * PITCH_W if y_down else (y - 0.5) * PITCH_W
    out: F32 = np.stack([mx, my], axis=-1).astype(np.float32)
    return out


def resample(t_ms: I64, pos: F32, t0: int, t1: int, fps: int = OUT_FPS) -> tuple[I64, F32]:
    """Linear resampling of (F, E, 2) samples onto a uniform `fps` grid covering [t0, t1].

    A target sample is missing (NaN) when either bracketing source sample is missing or the target lies
    outside the source range.
    """
    step = 1000.0 / fps
    n = int(np.floor((t1 - t0) / step)) + 1
    grid: I64 = (t0 + np.round(np.arange(n) * step)).astype(np.int64)
    f, e, _ = pos.shape
    out: F32 = np.full((n, e, 2), np.nan, dtype=np.float32)
    if f == 0:
        return grid, out
    src = t_ms.astype(np.float64)
    j = np.searchsorted(src, grid, side="right") - 1  # index of the sample at or before
    valid = (j >= 0) & (grid <= src[-1])
    j0 = np.clip(j, 0, f - 1)
    j1 = np.clip(j + 1, 0, f - 1)
    exact = valid & (src[j0] == grid)
    span = src[j1] - src[j0]
    w = np.where(span > 0, (grid - src[j0]) / np.where(span > 0, span, 1.0), 0.0).astype(np.float32)
    a = pos[j0]
    b = pos[j1]
    interp = a + (b - a) * w[:, None, None]
    interp = np.where(exact[:, None, None], a, interp)
    out[valid] = interp[valid]
    return grid, out


def smooth(pos: F32, entity_mask: np.ndarray[Any, np.dtype[np.bool_]], window: int = SMOOTH_WINDOW) -> F32:
    """Centred moving average over `window` frames for entities where `entity_mask` is True.

    Missing samples stay missing; the average uses the valid neighbours inside the window
    (edges use a truncated window).
    """
    if window <= 1:
        return pos
    half = window // 2
    out = pos.copy()
    sel = pos[:, entity_mask]  # (F, P, 2)
    valid = np.isfinite(sel)
    vals = np.where(valid, sel, 0.0).astype(np.float64)
    cnt = valid.astype(np.float64)
    pad_v = np.pad(vals, ((half, half), (0, 0), (0, 0)))
    pad_c = np.pad(cnt, ((half, half), (0, 0), (0, 0)))
    cs_v = np.concatenate([np.zeros((1, *pad_v.shape[1:])), np.cumsum(pad_v, axis=0)], axis=0)
    cs_c = np.concatenate([np.zeros((1, *pad_c.shape[1:])), np.cumsum(pad_c, axis=0)], axis=0)
    f = sel.shape[0]
    s_v = cs_v[window : window + f] - cs_v[0:f]
    s_c = cs_c[window : window + f] - cs_c[0:f]
    avg = np.where(s_c > 0, s_v / np.where(s_c > 0, s_c, 1.0), np.nan)
    avg = np.where(valid, avg, np.nan)
    out[:, entity_mask] = avg.astype(np.float32)
    return out


# ── encoding ────────────────────────────────────────────────────────────────
def encode_frames(pos: F32) -> str:
    """(F, E, 2) metres -> base64 little-endian Int16 decimetres, MISSING for NaN."""
    dm = np.round(pos * 10.0)
    dm = np.where(np.isfinite(dm), np.clip(dm, -32767, 32767), MISSING)
    return base64.b64encode(dm.astype("<i2").tobytes()).decode("ascii")


def decode_frames(b64: str, entity_count: int) -> F32:
    raw = np.frombuffer(base64.b64decode(b64), dtype="<i2")
    arr = raw.reshape(-1, entity_count, 2)
    out: F32 = np.where(arr == MISSING, np.nan, arr.astype(np.float32) / 10.0).astype(np.float32)
    return out


def gzip_json(obj: dict[str, Any]) -> bytes:
    return gzip.compress(json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8"), mtime=0)


def gunzip_json(data: bytes) -> dict[str, Any]:
    out: dict[str, Any] = json.loads(gzip.decompress(data).decode("utf-8"))
    return out


# ── builder ─────────────────────────────────────────────────────────────────
def clip_document(
    *,
    provider: str,
    attribution: str,
    teams: dict[str, TeamMeta],
    entities: list[EntityMeta],
    frames: F32,
    markers: list[Marker],
    moment: MomentSpec,
    title: str,
    t0_ms: int,
    freeze: bool = False,
) -> dict[str, Any]:
    return {
        "v": 1,
        "fps": OUT_FPS,
        "pitch": {"l": int(PITCH_L), "w": int(PITCH_W)},
        "provider": provider,
        "attribution": attribution,
        "teams": teams,
        "entities": entities,
        "frameCount": int(frames.shape[0]),
        "frames": encode_frames(frames),
        "markers": markers,
        "freeze": freeze,
        "kind": moment.kind,
        "label": moment.label,
        "title": title,
        "period": moment.period,
        "t0Ms": t0_ms,
    }


def build_from_track(track: Track, moment: MomentSpec, title: str) -> dict[str, Any]:
    """Cut, orient, resample, smooth and encode one moment from a provider track."""
    t0 = moment.t_start_ms - PAD_BEFORE_MS
    t1 = moment.t_end_ms + PAD_AFTER_MS
    in_period = track.period == moment.period
    sel = in_period & (track.t_ms >= t0 - 1000) & (track.t_ms <= t1 + 1000)
    idx = np.nonzero(sel)[0]
    if idx.size < 2:
        raise ValueError(f"no tracking samples for moment {moment.id} in [{t0}, {t1}] period {moment.period}")
    t_src = track.t_ms[idx]
    pos = track.pos[idx]
    flip = not home_attacks_right(track, moment.period)
    pos = orient(pos, flip)
    grid, rs = resample(t_src, pos, t0, t1, OUT_FPS)
    present = np.isfinite(rs[..., 0]).any(axis=0)
    present[0] = True  # always keep the ball slot
    keep = np.nonzero(present)[0]
    rs = rs[:, keep]
    ents = [track.entities[i] for i in keep]
    mask = np.array([e.get("k") == "p" for e in ents], dtype=bool)
    rs = smooth(rs, mask, SMOOTH_WINDOW)
    # Trim leading/trailing frames with no player at all (broadcast tracking gaps, e.g. replays on TV).
    any_player = np.isfinite(rs[:, mask, 0]).any(axis=1) if mask.any() else np.ones(rs.shape[0], dtype=bool)
    live = np.nonzero(any_player)[0]
    if live.size == 0:
        raise ValueError(f"no player positions for moment {moment.id}")
    first, last = int(live[0]), int(live[-1])
    rs = rs[first : last + 1]
    grid = grid[first : last + 1]
    t0 = int(grid[0])
    ev_f = round((moment.event_ms - t0) * OUT_FPS / 1000)
    ev_f = max(0, min(int(grid.shape[0]) - 1, ev_f))
    marker: Marker = {"f": ev_f, "type": moment.kind, "label": marker_label(moment)}
    if moment.num is not None:
        marker["num"] = moment.num
    return clip_document(
        provider=track.provider,
        attribution=track.attribution,
        teams={str(k): v for k, v in track.teams.items()},
        entities=ents,
        frames=rs,
        markers=[marker],
        moment=moment,
        title=title,
        t0_ms=t0,
    )


def marker_label(moment: MomentSpec) -> str:
    word = {"goal": "Goal", "shot": "Shot", "chance": "Chance", "highlight": "Highlight", "freeze_frame": "Shot"}
    base = word.get(moment.kind, moment.kind.title())
    return f"{base} · {moment.num}" if moment.num is not None else base


def highlight_windows(
    track: Track, period: int, *, count: int = 8, window_ms: int = 12000, final_third_m: float = 17.5
) -> list[tuple[int, int, float]]:
    """Fallback moments: top `count` non-overlapping windows by peak ball speed in a final third.

    Final third = |x| >= 17.5 m (pitch 105 m / 3 = 35 m, centred).
    Returns (t_start_ms, t_end_ms, peak_speed_mps) sorted by time.
    """
    idx = np.nonzero(track.period == period)[0]
    if idx.size < 3:
        return []
    t = track.t_ms[idx].astype(np.float64) / 1000.0
    ball = track.pos[idx, 0, :].astype(np.float64)
    dt = np.diff(t)
    d = np.linalg.norm(np.diff(ball, axis=0), axis=1)
    speed = np.where(dt > 0, d / np.where(dt > 0, dt, 1.0), np.nan)
    speed = np.where(speed > 40.0, np.nan, speed)  # drop teleports (> 40 m/s)
    x = ball[1:, 0]
    speed = np.where(np.abs(x) >= final_third_m, speed, np.nan)
    order = np.argsort(-np.nan_to_num(speed, nan=-1.0))
    chosen: list[tuple[int, int, float]] = []
    tt = track.t_ms[idx][1:]
    for k in order:
        s = float(speed[k])
        if not np.isfinite(s) or len(chosen) >= count:
            break
        centre = int(tt[k])
        a, b = centre - window_ms // 2, centre + window_ms // 2
        if any(not (b <= ca or a >= cb) for ca, cb, _ in chosen):
            continue
        chosen.append((a, b, s))
    return sorted(chosen)


def stats(clip: dict[str, Any]) -> dict[str, Any]:
    """Small summary used by the CLI."""
    return {"frames": clip["frameCount"], "entities": len(clip["entities"]), "freeze": clip["freeze"]}


__all__ = [
    "I64",
    "MISSING",
    "OUT_FPS",
    "Marker",
    "MomentSpec",
    "build_from_track",
    "clip_document",
    "decode_frames",
    "encode_frames",
    "gunzip_json",
    "gzip_json",
    "highlight_windows",
    "normalize_unit",
    "orient",
    "resample",
    "smooth",
    "window_for_event",
]
