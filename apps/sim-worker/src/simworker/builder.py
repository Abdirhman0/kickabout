"""Clip job: moment id -> clip.json.gz in MinIO + sim_clips status + events."""

from __future__ import annotations

import logging
import threading
import time
from collections import OrderedDict
from datetime import UTC, datetime
from typing import Any

import boto3
import redis

from . import db
from .clip import MomentSpec, build_from_track, gzip_json
from .config import Settings
from .events import publish_clip_update
from .providers import metrica, pff, skillcorner, statsbomb
from .track import Track

log = logging.getLogger("simworker.builder")


def object_key(moment_id: str) -> str:
    return f"sim/clips/{moment_id}.json.gz"


class TrackCache:
    """Tiny LRU of decoded tracks so consecutive builds from one match skip disk I/O."""

    def __init__(self, size: int = 3) -> None:
        self.size = size
        self._d: OrderedDict[str, Track] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: str, load: Any) -> Track:
        with self._lock:
            if key in self._d:
                self._d.move_to_end(key)
                return self._d[key]
        t: Track = load()
        with self._lock:
            self._d[key] = t
            while len(self._d) > self.size:
                self._d.popitem(last=False)
        return t


TRACKS = TrackCache()


def build_document(s: Settings, row: dict[str, Any]) -> dict[str, Any]:
    spec = MomentSpec(
        id=row["id"],
        kind=row["kind"],
        period=int(row["period"]),
        t_start_ms=int(row["t_start_ms"]),
        t_end_ms=int(row["t_end_ms"]),
        label=row["label"],
        team_side=row["team_side"],
    )
    provider, pmid, title = row["provider"], row["provider_match_id"], row["title"]
    if provider == "statsbomb":
        return statsbomb.build_freeze(s, pmid, row["home_name"], row["away_name"], spec, title)
    if provider == "skillcorner":
        track = TRACKS.get(f"sc:{pmid}", lambda: skillcorner.load_track(s, pmid))
    elif provider == "metrica":
        game = metrica.game_of(pmid)
        track = TRACKS.get(f"me:{game}", lambda: metrica.load_track(s, game))
    elif provider == "pff":
        track = TRACKS.get(f"pff:{pmid}", lambda: pff.load_track(s, pmid))
    else:
        raise ValueError(f"unknown provider {provider}")
    return build_from_track(track, spec, title)


class Builder:
    def __init__(self, s: Settings) -> None:
        self.s = s
        self.s3 = boto3.client(
            "s3",
            endpoint_url=s.s3_endpoint,
            aws_access_key_id=s.s3_access_key,
            aws_secret_access_key=s.s3_secret_key,
            region_name="us-east-1",
        )
        self.redis = redis.Redis.from_url(s.redis_url, decode_responses=True)

    def upload(self, key: str, body: bytes) -> None:
        self.s3.put_object(
            Bucket=self.s.s3_bucket, Key=key, Body=body, ContentType="application/json", ContentEncoding="gzip"
        )

    def exists(self, key: str) -> bool:
        try:
            self.s3.head_object(Bucket=self.s.s3_bucket, Key=key)
            return True
        except Exception:
            return False

    def run(self, moment_id: str) -> dict[str, Any]:
        """Build (or confirm) the clip for `moment_id`. Never raises: failures are recorded on the row."""
        t0 = time.perf_counter()
        conn = db.connect(self.s.database_url)
        try:
            row = db.moment_with_source(conn, moment_id)
            if row is None:
                raise LookupError(f"moment {moment_id} not found")
            clip = db.ensure_clip(conn, moment_id)
            cid, requester = clip["id"], clip["requested_by"]
            key = object_key(moment_id)
            if clip["status"] == "ready" and clip["object_key"] and self.exists(clip["object_key"]):
                publish_clip_update(self.redis, cid, moment_id, "ready", requester)
                return {"clipId": cid, "status": "ready", "cached": True, "ms": 0}
            db.set_clip(conn, cid, status="processing", error=None)
            publish_clip_update(self.redis, cid, moment_id, "processing", requester)
            try:
                doc = build_document(self.s, row)
                body = gzip_json(doc)
                self.upload(key, body)
            except Exception as e:
                log.exception("clip %s failed", cid)
                db.set_clip(conn, cid, status="failed", error=str(e)[:500], finished_at=datetime.now(UTC))
                publish_clip_update(self.redis, cid, moment_id, "failed", requester)
                return {"clipId": cid, "status": "failed", "error": str(e)}
            db.set_clip(
                conn,
                cid,
                status="ready",
                fps=int(doc["fps"]),
                frame_count=int(doc["frameCount"]),
                object_key=key,
                error=None,
                finished_at=datetime.now(UTC),
            )
            publish_clip_update(self.redis, cid, moment_id, "ready", requester)
            ms = round((time.perf_counter() - t0) * 1000)
            log.info("clip %s ready in %d ms (%d frames, %d bytes)", cid, ms, doc["frameCount"], len(body))
            return {"clipId": cid, "status": "ready", "ms": ms, "frames": doc["frameCount"], "bytes": len(body)}
        finally:
            conn.close()

    def fail(self, moment_id: str, error: str) -> None:
        conn = db.connect(self.s.database_url)
        try:
            clip = db.ensure_clip(conn, moment_id)
            db.set_clip(conn, clip["id"], status="failed", error=error[:500], finished_at=datetime.now(UTC))
            publish_clip_update(self.redis, clip["id"], moment_id, "failed", clip["requested_by"])
        finally:
            conn.close()
