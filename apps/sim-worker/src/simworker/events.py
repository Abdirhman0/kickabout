"""Shared event envelope (packages/contracts/src/envelope.ts) + ULID."""

from __future__ import annotations

import json
import os
import time
from datetime import UTC, datetime
from typing import Any, Protocol

CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
STREAM_ENTITY = "ev:entity"
STREAM_SIM = "ev:sim"
STREAM_MAXLEN = 100_000
TYPE_ENTITY_UPSERTED = "entity.upserted"
TYPE_SIM_CLIP_UPDATED = "sim.clip.updated"


def ulid(ms: int | None = None) -> str:
    t = int(time.time() * 1000) if ms is None else ms
    n = (t << 80) | int.from_bytes(os.urandom(10), "big")
    out = []
    for _ in range(26):
        out.append(CROCKFORD[n & 31])
        n >>= 5
    return "".join(reversed(out))


def envelope(
    type_: str, entity_id: str, payload: dict[str, Any], *, source: str = "historic", seq: int = 0
) -> dict[str, Any]:
    return {
        "id": ulid(),
        "type": type_,
        "occurredAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "source": source,
        "entityId": entity_id,
        "seq": seq,
        "payload": payload,
    }


class RedisLike(Protocol):
    def xadd(self, name: str, fields: dict[str, str], *, maxlen: int, approximate: bool) -> Any: ...
    def publish(self, channel: str, message: str) -> Any: ...


def publish_clip_update(r: Any, clip_id: str, moment_id: str, status: str, requester: str | None) -> dict[str, Any]:
    """XADD ev:sim and PUBLISH rt:user:{requester} with the same envelope."""
    env = envelope(TYPE_SIM_CLIP_UPDATED, clip_id, {"clipId": clip_id, "momentId": moment_id, "status": status})
    data = json.dumps(env, separators=(",", ":"))
    r.xadd(STREAM_SIM, {"envelope": data}, maxlen=STREAM_MAXLEN, approximate=True)
    if requester:
        r.publish(f"rt:user:{requester}", data)
    return env
