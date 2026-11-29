"""Synthetic tracking fixture: normalization, flip, resample, smoothing, encode/decode round-trip."""

from __future__ import annotations

import itertools
import math

import numpy as np
import pytest

from simworker.clip import (
    MISSING,
    MomentSpec,
    build_from_track,
    decode_frames,
    encode_frames,
    gunzip_json,
    gzip_json,
    highlight_windows,
    normalize_unit,
    orient,
    resample,
    smooth,
    window_for_event,
)
from simworker.events import envelope, ulid
from simworker.providers.base import contrast_text, minute_label
from simworker.track import EntityMeta, Track, home_attacks_right


def synthetic_track(*, home_attacks_right_p1: bool = True, fps: int = 10, seconds: int = 60) -> Track:
    """Ball + 2 home + 2 away players at 10 fps.

    Home players stand in the left half when attacking right. The ball moves at 1 m/s along x.
    Home player 1 moves along y at 2 m/s (linear => resample must be exact).
    """
    n = fps * seconds
    t = (np.arange(n) * (1000 // fps)).astype(np.int64)
    pos = np.full((n, 5, 2), np.nan, dtype=np.float32)
    s = np.arange(n) / fps
    side = -1.0 if home_attacks_right_p1 else 1.0
    pos[:, 0, 0] = -10 + s * 1.0
    pos[:, 0, 1] = 5.0
    pos[:, 1] = np.stack([np.full(n, 20.0 * side), -10 + 2.0 * s], axis=1)
    pos[:, 2] = (30.0 * side, 0.0)
    pos[:, 3] = (-25.0 * side, 3.0)
    pos[:, 4] = (-35.0 * side, -3.0)
    ents: list[EntityMeta] = [
        {"k": "ball"},
        {"k": "p", "side": "home", "num": 9, "name": "Home Nine"},
        {"k": "p", "side": "home", "num": 1, "name": "Keeper"},
        {"k": "p", "side": "away", "num": 4, "name": "Away Four"},
        {"k": "p", "side": "away", "num": 5, "name": "Away Five"},
    ]
    return Track(
        provider="test",
        attribution="Data: test",
        fps=float(fps),
        t_ms=t,
        period=np.ones(n, dtype=np.int16),
        pos=pos,
        entities=ents,
        teams={"home": {"name": "H", "color": "#ffffff"}, "away": {"name": "A", "color": "#000000"}},
    )


def test_normalize_unit_centres_and_flips_y() -> None:
    x = np.array([0.0, 0.5, 1.0], dtype=np.float32)
    y = np.array([0.0, 0.5, 1.0], dtype=np.float32)
    out = normalize_unit(x, y)
    assert out.tolist() == [[-52.5, 34.0], [0.0, 0.0], [52.5, -34.0]]
    up = normalize_unit(x, y, y_down=False)
    assert up[0].tolist() == [-52.5, -34.0]


def test_orient_rotates_180() -> None:
    p = np.array([[[10.0, 5.0], [np.nan, np.nan]]], dtype=np.float32)
    assert orient(p, False) is p
    f = orient(p, True)
    assert f[0, 0].tolist() == [-10.0, -5.0]
    assert np.isnan(f[0, 1]).all()


def test_direction_inference() -> None:
    assert home_attacks_right(synthetic_track(home_attacks_right_p1=True), 1) is True
    assert home_attacks_right(synthetic_track(home_attacks_right_p1=False), 1) is False


def test_resample_linear_exact_and_missing() -> None:
    t = np.array([0, 100, 200, 300], dtype=np.int64)
    pos = np.zeros((4, 1, 2), dtype=np.float32)
    pos[:, 0, 0] = [0.0, 1.0, 2.0, 3.0]
    pos[2, 0] = np.nan  # gap: samples bracketed by the missing frame become missing
    grid, out = resample(t, pos, 0, 300, fps=25)
    assert grid.tolist() == [0, 40, 80, 120, 160, 200, 240, 280]
    assert out[:, 0, 0][:3] == pytest.approx([0.0, 0.4, 0.8])
    assert all(math.isnan(v) for v in out[3:7, 0, 0])
    # 280 lies in [200, 300] where 200 is missing -> missing
    assert math.isnan(float(out[7, 0, 0]))
    # outside the source range -> missing
    _, out2 = resample(t, pos, -80, 400, fps=25)
    assert math.isnan(float(out2[0, 0, 0]))
    assert math.isnan(float(out2[-1, 0, 0]))


def test_smooth_players_only_and_keeps_linear_motion() -> None:
    rng = np.random.default_rng(1)
    f = 50
    pos = np.zeros((f, 2, 2), dtype=np.float32)
    pos[:, 0, 0] = rng.normal(0, 1, f)  # ball: must stay untouched
    pos[:, 1, 0] = np.arange(f, dtype=np.float32)  # linear: centred mean preserves interior values
    pos[:, 1, 1] = rng.normal(0, 1, f)
    pos[10, 1] = np.nan
    out = smooth(pos, np.array([False, True]))
    assert np.array_equal(out[:, 0], pos[:, 0])
    assert out[20, 1, 0] == pytest.approx(20.0)
    assert np.isnan(out[10, 1]).all()  # missing stays missing
    assert out[9, 1, 0] == pytest.approx((7 + 8 + 9 + 11) / 4)  # valid neighbours only
    assert np.nanstd(out[12:-3, 1, 1]) < np.nanstd(pos[12:-3, 1, 1])  # noise reduced
    assert out[0, 1, 0] == pytest.approx((0 + 1 + 2) / 3)  # truncated window at the edge


def test_encode_decode_roundtrip() -> None:
    pos = np.array([[[1.23, -4.56], [np.nan, np.nan]], [[52.5, -34.0], [0.04, 0.06]]], dtype=np.float32)
    b64 = encode_frames(pos)
    raw = np.frombuffer(__import__("base64").b64decode(b64), dtype="<i2")
    assert raw.tolist() == [12, -46, MISSING, MISSING, 525, -340, 0, 1]
    back = decode_frames(b64, 2)
    assert back.shape == (2, 2, 2)
    assert back[0, 0].tolist() == pytest.approx([1.2, -4.6])
    assert np.isnan(back[0, 1]).all()
    assert np.nanmax(np.abs(back - pos)) <= 0.05 + 1e-6


def test_build_from_track_window_resample_flip_and_marker() -> None:
    tr = synthetic_track(home_attacks_right_p1=False)
    a, b = window_for_event(30_000)
    m = MomentSpec(id="m1", kind="shot", period=1, t_start_ms=a, t_end_ms=b, label="31' Nine", team_side="home", num=9)
    doc = build_from_track(tr, m, "H 0-0 A")
    # [event-12s-2s, event+4s+1s] at 25 fps
    assert doc["fps"] == 25
    assert doc["frameCount"] == (19_000 // 40) + 1
    assert doc["t0Ms"] == 30_000 - 14_000
    assert doc["markers"] == [{"f": 14_000 // 40, "type": "shot", "label": "Shot · 9", "num": 9}]
    frames = decode_frames(doc["frames"], len(doc["entities"]))
    # home attacked right->left in the source => rotated, so home now defends the left half
    home_x = frames[:, 1:3, 0]
    assert float(np.nanmean(home_x)) < 0
    # ball (unsmoothed): source x = -10 + t_s, rotated => 10 - t_s, at clip frame 0 t = 16 s
    assert frames[0, 0, 0] == pytest.approx(-(-10 + 16.0), abs=0.05)
    assert frames[0, 0, 1] == pytest.approx(-5.0, abs=0.05)
    # linear player motion survives resample + smoothing (interior frame)
    t_s = (doc["t0Ms"] + 100 * 40) / 1000
    assert frames[100, 1, 1] == pytest.approx(-(-10 + 2 * t_s), abs=0.06)
    # gzip json round-trip
    assert gunzip_json(gzip_json(doc)) == doc


def test_build_rejects_empty_window() -> None:
    tr = synthetic_track()
    with pytest.raises(ValueError):
        build_from_track(tr, MomentSpec("x", "shot", 2, 0, 1000, "x"), "t")


def test_highlight_windows_non_overlapping_final_third() -> None:
    tr = synthetic_track(seconds=120)
    # inject fast ball bursts in the final third at 20 s, 50 s, 52 s (overlaps 50 s) and 90 s
    for sec, speed in ((20, 25.0), (50, 30.0), (52, 28.0), (90, 22.0)):
        i = sec * 10
        tr.pos[i - 1, 0] = (30.0, 0.0)
        tr.pos[i, 0] = (30.0 + speed / 10, 0.0)
    w = highlight_windows(tr, 1, count=8)
    centres = [(a + b) // 2 for a, b, _ in w]
    assert 50_000 in centres and 20_000 in centres and 90_000 in centres
    assert 52_000 not in centres
    for (_a1, b1, _), (a2, _b2, _) in itertools.pairwise(w):
        assert b1 <= a2


def test_helpers() -> None:
    assert minute_label(0, 1, "A") == "1' A"
    assert minute_label(61_000, 2, None) == "47'"
    assert contrast_text("#ffffff") == "#0A0D0B"
    assert contrast_text("#001536") == "#FFFFFF"
    u = ulid()
    assert len(u) == 26 and u.isalnum()
    env = envelope("entity.upserted", "id1", {"type": "moment", "id": "id1"})
    assert env["source"] == "historic" and env["seq"] == 0 and env["occurredAt"].endswith("Z")


def test_build_trims_untracked_lead_in() -> None:
    tr = synthetic_track()
    tr.pos[: 20 * 10] = np.nan  # nothing tracked before 20 s
    a, b = window_for_event(30_000)
    doc = build_from_track(tr, MomentSpec("m2", "goal", 1, a, b, "x"), "t")
    assert doc["t0Ms"] == 20_000
    assert doc["frameCount"] == (35_000 - 20_000) // 40 + 1
    assert doc["markers"][0]["f"] == 10_000 // 40
    frames = decode_frames(doc["frames"], len(doc["entities"]))
    assert np.isfinite(frames[0, 1:, 0]).any()
