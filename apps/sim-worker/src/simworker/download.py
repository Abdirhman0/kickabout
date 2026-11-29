"""Size-checked download cache for raw dataset files."""

from __future__ import annotations

import logging
import shutil
import urllib.request
from pathlib import Path

log = logging.getLogger("simworker.download")

USER_AGENT = "PitchWorldSimWorker/0.1"


def remote_size(url: str, timeout: float = 30.0) -> int | None:
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            n = r.headers.get("Content-Length")
            return int(n) if n is not None else None
    except Exception:
        return None


def fetch(url: str, dest: Path, *, offline_ok: bool = True) -> Path:
    """Download `url` to `dest` unless a file of the same size already exists.

    When the remote size cannot be determined (offline, HEAD unsupported) an existing file is kept.
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    size = remote_size(url)
    if dest.is_file() and (size is None or dest.stat().st_size == size):
        if size is None and not offline_ok:
            raise RuntimeError(f"cannot verify {url}")
        return dest
    log.info("download %s -> %s (%s bytes)", url, dest, size)
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as r, tmp.open("wb") as f:
        shutil.copyfileobj(r, f, length=1 << 20)
    if size is not None and tmp.stat().st_size != size:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f"size mismatch for {url}")
    tmp.replace(dest)
    return dest
