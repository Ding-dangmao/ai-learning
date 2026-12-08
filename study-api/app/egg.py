"""Easter-egg APIs on topc_learn."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.auth import UserCtx, current_user
from app.db import LEGACY_DATABASE_URL, learn_db

router = APIRouter(prefix="/egg", tags=["egg"])


def ok(data: Any = None) -> dict[str, Any]:
    return {"code": 0, "message": "ok", "data": data}


def _uid(user: UserCtx) -> str:
    """egg_claims.user_id is text — always compare as str(TOPC id)."""
    return str(user.id)


@router.get("/settings")
def egg_settings() -> dict[str, Any]:
    with learn_db() as conn:
        row = conn.execute(
            "SELECT enabled, unlock_hour, allowlist FROM egg_settings WHERE id = 1"
        ).fetchone()
    if not row:
        return ok({"enabled": True, "unlock_hour": 20, "allowlist": []})
    return ok(
        {
            "enabled": bool(row["enabled"]),
            "unlock_hour": int(row["unlock_hour"]),
            "allowlist": list(row["allowlist"] or []),
        }
    )


@router.get("/claim")
def get_claim(user: UserCtx = Depends(current_user)) -> dict[str, Any]:
    uid = _uid(user)
    with learn_db() as conn:
        row = conn.execute(
            "SELECT triggered_at FROM egg_claims WHERE user_id = %s",
            (uid,),
        ).fetchone()
    return ok(
        {
            "user_id": uid,
            "claimed": row is not None,
            "triggered_at": row["triggered_at"].isoformat() if row else None,
        }
    )


class ClaimIn(BaseModel):
    source: str | None = Field(default="client", max_length=64)


@router.post("/claim")
def post_claim(
    body: ClaimIn, user: UserCtx = Depends(current_user)
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    source = (body.source or "client")[:64]
    uid = _uid(user)
    with learn_db() as conn:
        conn.execute(
            """
            INSERT INTO egg_claims (user_id, username, triggered_at, source)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (user_id) DO UPDATE SET
              username = EXCLUDED.username,
              triggered_at = EXCLUDED.triggered_at,
              source = EXCLUDED.source
            """,
            (uid, user.username, now, source),
        )
    return ok({"user_id": uid, "claimed": True})


def _conn_has_learning(conn: Any, user_id: str) -> str:
    """yes / no / unknown for a single connection."""
    tables = ("learning_sessions", "learning_paths", "user_activity_trajectory")
    saw_empty = False
    saw_error = False
    for table in tables:
        try:
            row = conn.execute(
                f"SELECT 1 FROM {table} WHERE user_id = %s::uuid LIMIT 1",
                (user_id,),
            ).fetchone()
            if row:
                return "yes"
            saw_empty = True
        except Exception:
            saw_error = True
    if saw_empty and not saw_error:
        return "no"
    return "unknown"


def _has_learning(user_id: str) -> str:
    """Prefer learn_db (cutover target); optionally fall back to LEGACY URL."""
    try:
        with learn_db() as conn:
            result = _conn_has_learning(conn, user_id)
            if result == "yes":
                return "yes"
            learn_result = result
    except Exception:
        learn_result = "unknown"

    if LEGACY_DATABASE_URL:
        try:
            with psycopg.connect(LEGACY_DATABASE_URL) as conn:
                legacy = _conn_has_learning(conn, user_id)
                if legacy == "yes":
                    return "yes"
                if learn_result == "no" and legacy == "no":
                    return "no"
                if legacy != "unknown":
                    return legacy
        except Exception:
            pass

    return learn_result


@router.get("/eligibility")
def egg_eligibility(user: UserCtx = Depends(current_user)) -> dict[str, Any]:
    uid = _uid(user)
    with learn_db() as conn:
        settings = conn.execute(
            "SELECT enabled, unlock_hour, allowlist FROM egg_settings WHERE id = 1"
        ).fetchone()
        claimed = conn.execute(
            "SELECT 1 FROM egg_claims WHERE user_id = %s",
            (uid,),
        ).fetchone()
    enabled = True if not settings else bool(settings["enabled"])
    unlock_hour = 20 if not settings else int(settings["unlock_hour"])
    allowlist = [] if not settings else list(settings["allowlist"] or [])
    learning = _has_learning(uid)
    hour_ok = datetime.now().hour >= unlock_hour
    allow_ok = (not allowlist) or (
        (user.username or "") in allowlist or uid in allowlist
    )
    # Only explicit "no" learning footprint blocks; unknown still allows invite.
    eligible = (
        enabled
        and hour_ok
        and allow_ok
        and claimed is None
        and learning != "no"
    )
    return ok(
        {
            "eligible": eligible,
            "enabled": enabled,
            "hour_ok": hour_ok,
            "allow_ok": allow_ok,
            "claimed": claimed is not None,
            "learning": learning,
        }
    )
