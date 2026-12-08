"""User profile APIs — FE must not touch Postgres."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import UserCtx, current_user
from app.db import legacy_db

router = APIRouter(prefix="/profiles", tags=["profiles"])

PROFILE_PATCH_ALLOW = {
    "avatar_url",
    "bio",
    "business_context",
    "content_complexity",
    "current_tools",
    "daily_learning_time_minutes",
    "default_code_language",
    "default_content_complexity",
    "default_content_length",
    "default_content_style",
    "default_learning_approach",
    "default_preferred_examples",
    "display_name",
    "experience_level",
    "function",
    "goals_long_term",
    "goals_short_term",
    "immediate_challenge",
    "industry",
    "last_learning_date",
    "learning_goals",
    "learning_streak_days",
    "learning_style",
    "longest_streak_days",
    "notification_preferences",
    "onboarding_completed",
    "onboarding_completed_at",
    "preferred_formats",
    "preferred_learning_times",
    "preferred_pace",
    "role",
    "skill_ai_reasoning",
    "skill_apps",
    "skill_automation",
    "skill_data",
    "time_horizon",
    "timezone",
    "total_learning_time_minutes",
    "total_paths_completed",
    "total_steps_completed",
    "content_style_setup_version",
    "product_guide_version",
    "background",
    "skill_self_assessment",
    "target_level",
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


def _ensure_public_profile(
    conn: Any, user_id: str, username: str | None = None
) -> None:
    """Ensure community-facing profiles row exists (never deletes)."""
    label = (username or "").strip() or None
    existing = conn.execute(
        "SELECT id, username FROM profiles WHERE id = %s::uuid",
        (user_id,),
    ).fetchone()
    if not existing:
        conn.execute(
            """
            INSERT INTO profiles (id, username, updated_at)
            VALUES (%s::uuid, %s, now())
            ON CONFLICT (id) DO NOTHING
            """,
            (user_id, label),
        )
    elif label and not (existing.get("username") or "").strip():
        conn.execute(
            """
            UPDATE profiles
            SET username = %s, updated_at = now()
            WHERE id = %s::uuid
            """,
            (label, user_id),
        )


@router.get("/me")
def get_me(user: UserCtx = Depends(current_user)) -> dict[str, Any]:
    with legacy_db() as conn:
        row = conn.execute(
            "SELECT * FROM user_profiles WHERE user_id = %s::uuid",
            (user.id,),
        ).fetchone()
        if not row:
            row = conn.execute(
                """
                INSERT INTO user_profiles (user_id)
                VALUES (%s::uuid)
                RETURNING *
                """,
                (user.id,),
            ).fetchone()
        # Keep profiles in sync so community embeds never miss the author.
        display = None
        if row:
            display = (row.get("display_name") or "").strip() or None
        if not display:
            display = (user.username or "").strip() or None
        _ensure_public_profile(conn, user.id, display)
    return ok(_jsonable(dict(row) if row else None))


class ProfilePatch(BaseModel):
    updates: dict[str, Any] = Field(
        default_factory=dict,
        description="要更新的字段集合；未知字段会被忽略（白名单见接口说明）",
    )


@router.patch("/me")
def patch_me(
    body: ProfilePatch, user: UserCtx = Depends(current_user)
) -> dict[str, Any]:
    updates = {k: v for k, v in (body.updates or {}).items() if k in PROFILE_PATCH_ALLOW}
    if not updates:
        raise HTTPException(status_code=400, detail="无有效字段")
    updates["updated_at"] = datetime.now(timezone.utc)
    cols = list(updates.keys())
    sets = ", ".join(f"{c} = %s" for c in cols)
    vals = [updates[c] for c in cols]
    with legacy_db() as conn:
        row = conn.execute(
            f"""
            UPDATE user_profiles
            SET {sets}
            WHERE user_id = %s::uuid
            RETURNING *
            """,
            (*vals, user.id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="资料不存在")
        display = updates.get("display_name")
        if display:
            conn.execute(
                """
                INSERT INTO profiles (id, username, updated_at)
                VALUES (%s::uuid, %s, now())
                ON CONFLICT (id) DO UPDATE
                  SET username = EXCLUDED.username, updated_at = EXCLUDED.updated_at
                """,
                (user.id, display),
            )
    return ok(_jsonable(dict(row)))


class IdentityIn(BaseModel):
    display_name: str = Field(description="展示名，同时写入 profiles.username")


@router.post("/sync-identity")
def sync_identity(
    body: IdentityIn, user: UserCtx = Depends(current_user)
) -> dict[str, Any]:
    name = (body.display_name or "").strip()
    if not name:
        # Still ensure both rows exist so mapping never blanks out.
        with legacy_db() as conn:
            row = conn.execute(
                "SELECT user_id, display_name FROM user_profiles WHERE user_id = %s::uuid",
                (user.id,),
            ).fetchone()
            if not row:
                conn.execute(
                    "INSERT INTO user_profiles (user_id) VALUES (%s::uuid)",
                    (user.id,),
                )
            _ensure_public_profile(conn, user.id, user.username)
        return ok({"synced": False})
    with legacy_db() as conn:
        row = conn.execute(
            "SELECT user_id, display_name FROM user_profiles WHERE user_id = %s::uuid",
            (user.id,),
        ).fetchone()
        if not row:
            conn.execute(
                """
                INSERT INTO user_profiles (user_id, display_name)
                VALUES (%s::uuid, %s)
                """,
                (user.id, name),
            )
            public_name = name
        elif not (row.get("display_name") or "").strip():
            # Only fill empty display_name — never overwrite user-chosen name.
            conn.execute(
                """
                UPDATE user_profiles SET display_name = %s, updated_at = now()
                WHERE user_id = %s::uuid
                """,
                (name, user.id),
            )
            public_name = name
        else:
            public_name = str(row.get("display_name") or name).strip() or name

        # Always ensure profiles row; fill username only when missing.
        existing_p = conn.execute(
            "SELECT id, username FROM profiles WHERE id = %s::uuid",
            (user.id,),
        ).fetchone()
        if not existing_p:
            conn.execute(
                """
                INSERT INTO profiles (id, username, updated_at)
                VALUES (%s::uuid, %s, now())
                ON CONFLICT (id) DO NOTHING
                """,
                (user.id, public_name),
            )
        elif not (existing_p.get("username") or "").strip():
            conn.execute(
                """
                UPDATE profiles
                SET username = %s, updated_at = now()
                WHERE id = %s::uuid
                """,
                (public_name, user.id),
            )
    return ok({"synced": True})


@router.post("/me/sync-stats")
def sync_stats(user: UserCtx = Depends(current_user)) -> dict[str, Any]:
    """Recompute streak/time from learning_sessions into user_profiles."""
    from datetime import date, timedelta

    with legacy_db() as conn:
        sessions = conn.execute(
            """
            SELECT duration_seconds, started_at, ended_at
            FROM learning_sessions
            WHERE user_id = %s::uuid
            """,
            (user.id,),
        ).fetchall()
        total_seconds = 0
        days: set[str] = set()
        for s in sessions:
            dur = s.get("duration_seconds") or 0
            if not dur and s.get("started_at") and s.get("ended_at"):
                dur = max(
                    0,
                    int((s["ended_at"] - s["started_at"]).total_seconds()),
                )
            total_seconds += int(dur or 0)
            if s.get("started_at"):
                days.add(s["started_at"].date().isoformat())

        total_minutes = round(total_seconds / 60)
        sorted_days = sorted(days)
        longest = 0
        run = 0
        prev: str | None = None
        for day in sorted_days:
            if prev and date.fromisoformat(day) == date.fromisoformat(prev) + timedelta(
                days=1
            ):
                run += 1
            else:
                run = 1
            longest = max(longest, run)
            prev = day

        today = datetime.now().date()
        dayset = set(sorted_days)
        current = 0
        cursor = today
        if today.isoformat() in dayset or (today - timedelta(days=1)).isoformat() in dayset:
            if today.isoformat() not in dayset:
                cursor = today - timedelta(days=1)
            while cursor.isoformat() in dayset:
                current += 1
                cursor = cursor - timedelta(days=1)

        existing = conn.execute(
            "SELECT longest_streak_days FROM user_profiles WHERE user_id = %s::uuid",
            (user.id,),
        ).fetchone()
        longest = max(longest, int((existing or {}).get("longest_streak_days") or 0))

        conn.execute(
            """
            UPDATE user_profiles SET
              total_learning_time_minutes = %s,
              learning_streak_days = %s,
              longest_streak_days = %s,
              updated_at = now()
            WHERE user_id = %s::uuid
            """,
            (total_minutes, current, longest, user.id),
        )
    return ok(
        {
            "totalLearningTimeMinutes": total_minutes,
            "currentStreakDays": current,
            "longestStreakDays": longest,
            "activeDays": len(days),
            "dailyAverageMinutes": round(total_minutes / len(days)) if days else 0,
        }
    )
