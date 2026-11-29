"""BullMQ consumer for queue `sim` + /healthz /readyz on PORT."""

from __future__ import annotations

import asyncio
import json
import logging
import signal
import urllib.request
from typing import Any

import psycopg
import redis

from .builder import Builder
from .config import Settings

log = logging.getLogger("simworker.worker")
QUEUE = "sim"


async def _check_all(s: Settings) -> dict[str, str]:
    def pg() -> None:
        with psycopg.connect(s.database_url, connect_timeout=2) as c:
            c.execute("select 1")

    def rd() -> None:
        if not redis.Redis.from_url(s.redis_url, socket_timeout=2).ping():
            raise RuntimeError("no pong")

    def s3() -> None:
        with urllib.request.urlopen(f"{s.s3_endpoint}/minio/health/live", timeout=2) as r:
            if r.status != 200:
                raise RuntimeError(f"HTTP {r.status}")

    out: dict[str, str] = {}
    for name, fn in (("postgres", pg), ("redis", rd), ("s3", s3)):
        try:
            await asyncio.wait_for(asyncio.to_thread(fn), 2.5)
            out[name] = "ok"
        except Exception as e:
            out[name] = str(e) or type(e).__name__
    return out


async def start_health(s: Settings, host: str = "0.0.0.0") -> asyncio.Server:
    async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            line = await asyncio.wait_for(reader.readline(), 5)
            parts = line.decode("latin-1").split()
            path = parts[1] if len(parts) > 1 else "/"
            while (await reader.readline()) not in (b"\r\n", b"\n", b""):
                pass
            body: dict[str, Any]
            if path == "/healthz":
                code, body = 200, {"ok": True}
            elif path == "/readyz":
                checks = await _check_all(s)
                ok = all(v == "ok" for v in checks.values())
                code, body = (200 if ok else 503), {"ok": ok, "checks": checks}
            else:
                code, body = 404, {"error": {"code": "NOT_FOUND", "message": "Route not found"}}
            data = json.dumps(body).encode()
            reason = {200: "OK", 404: "Not Found", 503: "Service Unavailable"}[code]
            writer.write(
                f"HTTP/1.1 {code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {len(data)}\r\n"
                f"Connection: close\r\n\r\n".encode()
                + data
            )
            await writer.drain()
        except Exception:
            pass
        finally:
            writer.close()

    return await asyncio.start_server(handle, host, s.port)


async def run_worker(s: Settings) -> None:
    from bullmq import Worker

    builder = Builder(s)
    server = await start_health(s)
    log.info("health on :%d", s.port)

    async def process(job: Any, _token: str) -> dict[str, Any]:
        moment_id = str((job.data or {}).get("momentId") or "")
        if not moment_id:
            raise ValueError("payload must be {momentId}")
        try:
            result: dict[str, Any] = await asyncio.wait_for(asyncio.to_thread(builder.run, moment_id), s.job_timeout_s)
        except TimeoutError:
            await asyncio.to_thread(builder.fail, moment_id, f"timeout after {s.job_timeout_s:.0f} s")
            raise
        if result.get("status") == "failed":
            raise RuntimeError(result.get("error") or "build failed")
        return result

    worker = Worker(QUEUE, process, {"connection": s.redis_url, "concurrency": s.concurrency, "autorun": False})
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop.set)
        except (NotImplementedError, RuntimeError):  # Windows
            signal.signal(sig, lambda *_: loop.call_soon_threadsafe(stop.set))
    runner = asyncio.create_task(worker.run())
    log.info("consuming queue %s (concurrency %d, timeout %.0f s)", QUEUE, s.concurrency, s.job_timeout_s)
    await stop.wait()
    log.info("shutting down")
    await worker.close()
    runner.cancel()
    server.close()
