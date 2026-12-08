"""Learning session APIs — FE must not touch Postgres."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import UserCtx, current_user
from app.db import legacy_db

router = APIRouter(prefix="/sessions", tags=["sessions"])

SESSION_PATCH_ALLOW = {
    "ended_at",
    "duration_seconds",
    "active_seconds",
    "audio_played",
    "audio_completed",
    "interactions_count",
    "content_scrolled_percent",
}


def ok(data: Any = None) -> dict[str, Any]:
    return {"code": 0, "message": "ok", "data": data}


def _jsonable(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    out: dict[str, Any] = {}
    for k, v in row.items():
        if hasattr(v, "isoformat"):
            out[k] = v.isoformat()
        else:
            out[k] = v
    return out


class SessionCreate(BaseModel):
    path_id: str | None = Field(default=None, description="学习路径 ID")
    step_id: str | None = Field(default=None, description="学习步骤 ID")
    content_mode: str | None = Field(default=None, description="内容形态，如 tutorial/podcast")
    referrer_source: str | None = Field(default=None, description="来源渠道")
    device_type: str | None = Field(default=None, description="设备类型")
    started_at: str | None = Field(default=None, description="开始时间（ISO8601），默认现在")


@router.post("")
def create_session(
    body: SessionCreate, user: UserCtx = Depends(current_user)
) -> dict[str, Any]:
    sid = str(uuid4())
    started = body.started_at or datetime.now(timezone.utc).isoformat()
    with legacy_db() as conn:
        row = conn.execute(
            """
            INSERT INTO learning_sessions (
              id, user_id, path_id, step_id, content_mode, referrer_source,
              device_type, started_at, active_seconds
            ) VALUES (
              %s::uuid, %s::uuid,
              NULLIF(%s, '')::uuid, NULLIF(%s, '')::uuid,
              %s, %s, %s, %s::timestamptz, 0
            )
            RETURNING *
            """,
            (
                sid,
                user.id,
                body.path_id or "",
                body.step_id or "",
                body.content_mode,
                body.referrer_source,
                body.device_type,
                started,
            ),
        ).fetchone()
    return ok(_jsonable(dict(row) if row else None))


class SessionPatch(BaseModel):
    updates: dict[str, Any] = Field(default_factory=dict)


@router.patch("/{session_id}")
def patch_session(
    session_id: str,
    body: SessionPatch,
    user: UserCtx = Depends(current_user),
) -> dict[str, Any]:
    updates = {
        k: v for k, v in (body.updates or {}).items() if k in SESSION_PATCH_ALLOW
    }
    if not updates:
        raise HTTPException(status_code=400, detail="无有效字段")
    cols = list(updates.keys())
    sets = ", ".join(f"{c} = %s" for c in cols)
    vals = [updates[c] for c in cols]
    with legacy_db() as conn:
        row = conn.execute(
            f"""
            UPDATE learning_sessions
            SET {sets}
            WHERE id = %s::uuid AND user_id = %s::uuid
            RETURNING *
            """,
            (*vals, session_id, user.id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="会话不存在")
    return ok(_jsonable(dict(row)))
