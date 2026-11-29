"""Postgres access (psycopg 3). Table definitions live in packages/db/src/schema/sim.ts."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.rows import dict_row

from .events import STREAM_ENTITY, TYPE_ENTITY_UPSERTED, envelope
from .providers.base import SourceRecord

log = logging.getLogger("simworker.db")


def connect(url: str) -> psycopg.Connection[dict[str, Any]]:
    return psycopg.connect(url, row_factory=dict_row, autocommit=False)


@dataclass
class CatalogResult:
    sources: int = 0
    moments_total: int = 0
    moments_new: int = 0
    linked: int = 0


def _link_fixture(cur: psycopg.Cursor[dict[str, Any]], rec: SourceRecord) -> str | None:
    if rec.match_date is None:
        return None
    cur.execute(
        """
        select f.id from fixtures f
          join teams h on h.id = f.home_team_id
          join teams a on a.id = f.away_team_id
         where f.replay_run_id is null
           and (f.kickoff_utc at time zone 'UTC')::date between %(d)s::date - 1 and %(d)s::date + 1
           and (lower(h.name) like '%%' || lower(%(h)s) || '%%' or lower(%(h)s) like '%%' || lower(h.name) || '%%')
           and (lower(a.name) like '%%' || lower(%(a)s) || '%%' or lower(%(a)s) like '%%' || lower(a.name) || '%%')
         order by f.kickoff_utc limit 1
        """,
        {"d": rec.match_date, "h": rec.home_name, "a": rec.away_name},
    )
    row = cur.fetchone()
    return str(row["id"]) if row else None


def write_catalog(
    conn: psycopg.Connection[dict[str, Any]], records: list[SourceRecord], *, emit_all: bool = False
) -> CatalogResult:
    """Upsert sources and moments; one ev:entity outbox row per new or changed moment (same transaction).

    `emit_all` re-emits ev:entity for unchanged moments too (search re-index).
    """
    res = CatalogResult()
    with conn.transaction(), conn.cursor() as cur:
        for rec in records:
            fixture_id = _link_fixture(cur, rec)
            cur.execute(
                """
                insert into sim_sources (provider, provider_match_id, title, home_name, away_name, match_date, fps,
                                         has_events, license_note, fixture_id)
                values (%(provider)s, %(pmid)s, %(title)s, %(home)s, %(away)s, %(date)s, %(fps)s, %(ev)s, %(lic)s, %(fx)s)
                on conflict (provider, provider_match_id) do update set
                  title = excluded.title, home_name = excluded.home_name, away_name = excluded.away_name,
                  match_date = excluded.match_date, fps = excluded.fps, has_events = excluded.has_events,
                  license_note = excluded.license_note,
                  fixture_id = coalesce(excluded.fixture_id, sim_sources.fixture_id)
                returning id, fixture_id
                """,
                {
                    "provider": rec.provider,
                    "pmid": rec.provider_match_id,
                    "title": rec.title,
                    "home": rec.home_name,
                    "away": rec.away_name,
                    "date": rec.match_date,
                    "fps": rec.fps,
                    "ev": rec.has_events,
                    "lic": rec.license_note,
                    "fx": fixture_id,
                },
            )
            row = cur.fetchone()
            assert row is not None
            source_id = str(row["id"])
            res.sources += 1
            if row["fixture_id"]:
                res.linked += 1
            for m in rec.moments:
                cur.execute(
                    """
                    select id, label, sort, team_side::text as team_side, t_end_ms from sim_moments
                     where source_id = %s and kind = %s and period = %s and t_start_ms = %s
                    """,
                    (source_id, m.kind, m.period, m.t_start_ms),
                )
                existing = cur.fetchone()
                if existing is None:
                    cur.execute(
                        """
                        insert into sim_moments (source_id, kind, period, t_start_ms, t_end_ms, label, team_side, sort)
                        values (%s, %s, %s, %s, %s, %s, %s, %s) returning id
                        """,
                        (source_id, m.kind, m.period, m.t_start_ms, m.t_end_ms, m.label, m.team_side, m.sort),
                    )
                    got = cur.fetchone()
                    assert got is not None
                    moment_id = str(got["id"])
                    res.moments_new += 1
                else:
                    moment_id = str(existing["id"])
                    unchanged = (
                        existing["label"] == m.label
                        and existing["sort"] == m.sort
                        and existing["team_side"] == m.team_side
                        and existing["t_end_ms"] == m.t_end_ms
                    )
                    if unchanged and not emit_all:
                        res.moments_total += 1
                        continue
                    if not unchanged:
                        cur.execute(
                            "update sim_moments set label = %s, sort = %s, team_side = %s, t_end_ms = %s where id = %s",
                            (m.label, m.sort, m.team_side, m.t_end_ms, moment_id),
                        )
                res.moments_total += 1
                env = envelope(TYPE_ENTITY_UPSERTED, moment_id, {"type": "moment", "id": moment_id})
                cur.execute(
                    "insert into outbox (stream, channel, envelope) values (%s, null, %s::jsonb)",
                    (STREAM_ENTITY, json.dumps(env)),
                )
    return res


# ── clip job helpers ────────────────────────────────────────────────────────
def moment_with_source(conn: psycopg.Connection[dict[str, Any]], moment_id: str) -> dict[str, Any] | None:
    with conn.cursor() as cur:
        cur.execute(
            """
            select m.id::text as id, m.kind::text as kind, m.period, m.t_start_ms, m.t_end_ms, m.label,
                   m.team_side::text as team_side, s.id::text as source_id, s.provider::text as provider,
                   s.provider_match_id, s.title, s.home_name, s.away_name
              from sim_moments m join sim_sources s on s.id = m.source_id
             where m.id = %s
            """,
            (moment_id,),
        )
        row = cur.fetchone()
    conn.commit()
    return row


def ensure_clip(conn: psycopg.Connection[dict[str, Any]], moment_id: str) -> dict[str, Any]:
    with conn.transaction(), conn.cursor() as cur:
        cur.execute(
            """
            insert into sim_clips (moment_id, status) values (%s, 'queued')
            on conflict (moment_id) do update set moment_id = excluded.moment_id
            returning id::text as id, status::text as status, requested_by::text as requested_by, object_key
            """,
            (moment_id,),
        )
        row = cur.fetchone()
    assert row is not None
    return row


def set_clip(conn: psycopg.Connection[dict[str, Any]], clip_id: str, **fields: Any) -> None:
    cols = ", ".join(f"{k} = %({k})s" for k in fields)
    with conn.transaction(), conn.cursor() as cur:
        cur.execute(f"update sim_clips set {cols} where id = %(id)s", {**fields, "id": clip_id})
