"""Shared provider records."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from ..clip import MomentKind


@dataclass
class MomentRecord:
    kind: MomentKind
    period: int
    t_start_ms: int
    t_end_ms: int
    label: str
    team_side: str = "none"
    sort: int = 0


@dataclass
class SourceRecord:
    provider: str
    provider_match_id: str
    title: str
    home_name: str
    away_name: str
    match_date: date | None
    fps: int
    has_events: bool
    license_note: str
    moments: list[MomentRecord] = field(default_factory=list)


def minute_label(ms_in_period: int, period: int, player: str | None) -> str:
    """`64' N. Moreno` — minute in match clock (period 2 starts at 45')."""
    base = {1: 0, 2: 45, 3: 90, 4: 105}.get(period, 0)
    minute = base + ms_in_period // 60000 + 1
    return f"{minute}' {player}".strip() if player else f"{minute}'"


def contrast_text(hex_color: str) -> str:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return "#FFFFFF"
    r, g, b = (int(h[i : i + 2], 16) for i in (0, 2, 4))
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return "#0A0D0B" if lum > 150 else "#FFFFFF"


HOME_DEFAULT = "#7AB8FF"
AWAY_DEFAULT = "#F2A93B"
