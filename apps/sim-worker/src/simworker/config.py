"""Runtime configuration (environment variables, repo-root .env fallback)."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path

MAIN_CHECKOUT_DATA_DIR = "C:/Users/GAMING/Desktop/LIFE_OS/04_PROJECTS/ACTIVE/fc12/data/raw"

_ENV_LINE = re.compile(r"^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$")


def load_dotenv(start: Path | None = None) -> None:
    """Load the nearest `.env` walking up from `start` without overriding variables already set."""
    here = (start or Path(__file__)).resolve()
    for d in [here, *here.parents][:8]:
        f = d / ".env" if d.is_dir() else d.parent / ".env"
        if f.is_file():
            for line in f.read_text(encoding="utf-8").splitlines():
                m = _ENV_LINE.match(line)
                if not m:
                    continue
                key, val = m.group(1), m.group(2) or ""
                if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
                    val = val[1:-1]
                os.environ.setdefault(key, val)
            return


def _list(name: str, default: str) -> list[str]:
    raw = os.environ.get(name) or default
    return [s.strip() for s in raw.split(",") if s.strip()]


def _default_data_dir() -> str:
    if os.environ.get("DATA_DIR"):
        return os.environ["DATA_DIR"]
    if Path(MAIN_CHECKOUT_DATA_DIR).is_dir():
        return MAIN_CHECKOUT_DATA_DIR
    return str(Path.cwd() / "data" / "raw")


@dataclass(frozen=True)
class Settings:
    database_url: str
    redis_url: str
    s3_endpoint: str
    s3_access_key: str
    s3_secret_key: str
    s3_bucket: str
    data_dir: Path
    port: int
    concurrency: int = 2
    job_timeout_s: float = 120.0
    skillcorner_matches: list[str] = field(default_factory=list)
    metrica_games: list[str] = field(default_factory=list)
    statsbomb_competitions: list[tuple[int, int]] = field(default_factory=list)
    statsbomb_matches_per_competition: int = 2

    @property
    def cache_dir(self) -> Path:
        return self.data_dir / "cache"


def load_settings() -> Settings:
    load_dotenv()
    comps: list[tuple[int, int]] = []
    for item in _list("SIM_STATSBOMB_COMPETITIONS", "43:106,55:282"):
        c, s = item.split(":")
        comps.append((int(c), int(s)))
    return Settings(
        database_url=os.environ.get("DATABASE_URL", "postgres://pw:pw@localhost:5432/pitchworld"),
        redis_url=os.environ.get("REDIS_URL", "redis://localhost:6379"),
        s3_endpoint=os.environ.get("S3_ENDPOINT", "http://localhost:9000"),
        s3_access_key=os.environ.get("S3_ACCESS_KEY", "pwadmin"),
        s3_secret_key=os.environ.get("S3_SECRET_KEY", "pwpwpwpw"),
        s3_bucket=os.environ.get("S3_BUCKET", "pitchworld"),
        data_dir=Path(_default_data_dir()),
        # SIM_WORKER_PORT wins so a shared repo .env (whose PORT is the api's) does not collide.
        port=int(os.environ.get("SIM_WORKER_PORT") or os.environ.get("PORT") or "3005"),
        concurrency=int(os.environ.get("SIM_CONCURRENCY", "2")),
        job_timeout_s=float(os.environ.get("SIM_JOB_TIMEOUT_S", "120")),
        skillcorner_matches=_list("SIM_SKILLCORNER_MATCHES", "2017461,2015213"),
        metrica_games=_list("SIM_METRICA_GAMES", "1,2,3"),
        statsbomb_competitions=comps,
        statsbomb_matches_per_competition=int(os.environ.get("SIM_STATSBOMB_MATCHES_PER_COMPETITION", "2")),
    )
