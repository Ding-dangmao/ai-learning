"""Public tutorial/article share: create (auth) + read (no auth)."""

from __future__ import annotations

import secrets
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from app.auth import UserCtx, current_user
from app.db import learn_db

router = APIRouter(prefix="/share", tags=["share"])

_READING_KEYS = ("family", "size", "lineHeight", "paper")
_ALLOWED = {
    "family": {"sans", "serif", "song", "mono"},
    "size": {"sm", "md", "lg", "xl"},
    "lineHeight": {"tight", "normal", "loose"},
    "paper": {"paper", "white", "mist", "sage", "sepia", "night"},
}


def _new_token() -> str:
    return secrets.token_urlsafe(12).replace("-", "x").replace("_", "y")[:16]


def _sanitize_reading_style(raw: Any) -> dict[str, str]:
    out: dict[str, str] = {
        "family": "sans",
        "size": "md",
        "lineHeight": "normal",
        "paper": "paper",
    }
    if not isinstance(raw, dict):
        return out
    for key in _READING_KEYS:
        val = raw.get(key)
        if isinstance(val, str) and val in _ALLOWED[key]:
            out[key] = val
    return out


def _path_prefs(row: dict[str, Any]) -> dict[str, str | None]:
    keys = (
        "content_style",
        "content_length",
        "content_complexity",
        "preferred_examples",
        "learning_approach",
        "code_language",
    )
    return {k: (str(row[k]) if row.get(k) not in (None, "") else None) for k in keys}


class CreateTutorialShareIn(BaseModel):
    path_id: str = Field(..., min_length=32, max_length=64, description="要分享的学习路径 ID")
    reading_style: dict[str, Any] | None = Field(
        default=None, description="分享页的阅读样式覆盖"
    )


class CreateShareIn(BaseModel):
    """Legacy single-step share — still accepted, creates path share."""

    step_id: str | None = Field(default=None, description="（旧版）单个步骤 ID")
    path_id: str | None = Field(default=None, description="学习路径 ID")
    reading_style: dict[str, Any] | None = Field(default=None, description="阅读样式覆盖")


def _insert_tutorial_share(
    *,
    path_id: str,
    user_id: str,
    reading_style: dict[str, str],
) -> str:
    with learn_db() as conn:
        path = conn.execute(
            """
            SELECT id, user_id FROM learning_paths WHERE id = %s::uuid
            """,
            (path_id,),
        ).fetchone()
        if not path:
            raise HTTPException(status_code=404, detail="教程不存在")
        if str(path["user_id"]) != str(user_id):
            raise HTTPException(status_code=403, detail="仅作者可分享")

        ready = conn.execute(
            """
            SELECT count(*)::int AS n
            FROM learning_steps
            WHERE path_id = %s::uuid
              AND detailed_content IS NOT NULL
              AND btrim(detailed_content) <> ''
            """,
            (path_id,),
        ).fetchone()
        if not ready or int(ready.get("n") or 0) < 1:
            raise HTTPException(status_code=400, detail="请先生成正文再分享")

        existing = conn.execute(
            """
            SELECT token FROM tutorial_shares
            WHERE path_id = %s::uuid AND revoked_at IS NULL AND created_by = %s::uuid
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (path_id, user_id),
        ).fetchone()
        if existing:
            return str(existing["token"])

        import json

        style_json = json.dumps(reading_style, ensure_ascii=False)
        token = _new_token()
        for _ in range(5):
            try:
                conn.execute(
                    """
                    INSERT INTO tutorial_shares (token, path_id, created_by, reading_style)
                    VALUES (%s, %s::uuid, %s::uuid, %s::jsonb)
                    """,
                    (token, path_id, user_id, style_json),
                )
                return token
            except Exception:
                token = _new_token()
        raise HTTPException(status_code=500, detail="创建分享失败")


def _refresh_style_json(token: str, reading_style: dict[str, str]) -> None:
    import json

    with learn_db() as conn:
        conn.execute(
            """
            UPDATE tutorial_shares
            SET reading_style = %s::jsonb
            WHERE token = %s
            """,
            (json.dumps(reading_style, ensure_ascii=False), token),
        )


@router.post("/tutorials")
def create_tutorial_share(
    body: CreateTutorialShareIn,
    user: UserCtx = Depends(current_user),
) -> dict[str, Any]:
    style = _sanitize_reading_style(body.reading_style)
    token = _insert_tutorial_share(
        path_id=str(body.path_id).strip(),
        user_id=str(user.id),
        reading_style=style,
    )
    # Ensure style written even on reuse path that returned early before update with Json
    _refresh_style_json(token, style)
    return {"token": token, "url_path": f"/s/{token}", "path_id": str(body.path_id).strip()}


@router.post("/articles")
def create_article_share(
    body: CreateShareIn,
    user: UserCtx = Depends(current_user),
) -> dict[str, Any]:
    """Prefer path share. Accepts path_id or step_id (resolves to path)."""
    path_id = (body.path_id or "").strip() or None
    step_id = (body.step_id or "").strip() or None
    if not path_id and step_id:
        with learn_db() as conn:
            step = conn.execute(
                "SELECT path_id FROM learning_steps WHERE id = %s::uuid",
                (step_id,),
            ).fetchone()
            if not step:
                raise HTTPException(status_code=404, detail="步骤不存在")
            path_id = str(step["path_id"])
    if not path_id:
        raise HTTPException(status_code=400, detail="缺少 path_id 或 step_id")
    style = _sanitize_reading_style(body.reading_style)
    token = _insert_tutorial_share(
        path_id=path_id, user_id=str(user.id), reading_style=style
    )
    _refresh_style_json(token, style)
    return {
        "token": token,
        "url_path": f"/s/{token}",
        "path_id": path_id,
        "step_id": step_id,
    }


def _load_tutorial_share(token: str) -> dict[str, Any]:
    with learn_db() as conn:
        row = conn.execute(
            """
            SELECT s.token, s.path_id, s.created_by, s.revoked_at, s.reading_style,
                   lp.topic, lp.title AS path_title,
                   lp.content_style, lp.content_length, lp.content_complexity,
                   lp.preferred_examples, lp.learning_approach, lp.code_language
            FROM tutorial_shares s
            JOIN learning_paths lp ON lp.id = s.path_id
            WHERE s.token = %s
            """,
            (token,),
        ).fetchone()
        if not row:
            # Fall back to legacy single-article shares
            legacy = conn.execute(
                """
                SELECT s.token, s.path_id, s.created_by, s.revoked_at,
                       lp.topic, lp.title AS path_title,
                       lp.content_style, lp.content_length, lp.content_complexity,
                       lp.preferred_examples, lp.learning_approach, lp.code_language
                FROM article_shares s
                JOIN learning_paths lp ON lp.id = s.path_id
                WHERE s.token = %s
                """,
                (token,),
            ).fetchone()
            if not legacy:
                raise HTTPException(status_code=404, detail="分享不存在")
            if legacy.get("revoked_at"):
                raise HTTPException(status_code=410, detail="分享已失效")
            data = dict(legacy)
            data["reading_style"] = {}
            data["_legacy"] = True
            return data
        if row.get("revoked_at"):
            raise HTTPException(status_code=410, detail="分享已失效")
        return dict(row)


def _load_steps(path_id: str) -> list[dict[str, Any]]:
    with learn_db() as conn:
        rows = conn.execute(
            """
            SELECT id, title, content, detailed_content, order_index, completed
            FROM learning_steps
            WHERE path_id = %s::uuid
            ORDER BY order_index ASC
            """,
            (path_id,),
        ).fetchall()
    steps: list[dict[str, Any]] = []
    for r in rows or []:
        body = r.get("detailed_content") or ""
        if not str(body).strip():
            continue
        steps.append(
            {
                "id": str(r["id"]),
                "title": r.get("title") or f"步骤 {(r.get('order_index') or 0) + 1}",
                "summary": (r.get("content") or "")[:280],
                "content": body,
                "order_index": int(r.get("order_index") or 0),
            }
        )
    if not steps:
        raise HTTPException(status_code=404, detail="教程正文尚未生成")
    return steps


@router.get("/tutorials/{token}")
@router.get("/articles/{token}")
def get_shared_tutorial(token: str) -> dict[str, Any]:
    row = _load_tutorial_share(token.strip())
    path_id = str(row["path_id"])
    steps = _load_steps(path_id)
    style = _sanitize_reading_style(row.get("reading_style"))
    return {
        "token": row["token"],
        "path_id": path_id,
        "topic": row.get("topic") or "",
        "path_title": row.get("path_title") or None,
        "preferences": _path_prefs(row),
        "reading_style": style,
        "steps": steps,
        # legacy single-article fields (first step) for old clients
        "step_id": steps[0]["id"],
        "title": steps[0]["title"],
        "content": steps[0]["content"],
        "order_index": steps[0]["order_index"],
        "code_language": (row.get("code_language") or None),
    }


@router.get("/tutorials/{token}/images/{book_id}/{block_id}")
@router.get("/articles/{token}/images/{book_id}/{block_id}")
async def get_shared_image(
    token: str,
    book_id: UUID,
    block_id: UUID,
) -> Response:
    row = _load_tutorial_share(token.strip())
    steps = _load_steps(str(row["path_id"]))
    bid = str(block_id).lower()
    book = str(book_id).lower()
    blob = "\n".join(str(s.get("content") or "") for s in steps).lower()
    # Allow when this figure (or its book) is referenced in any shared step body.
    if bid not in blob and book not in blob:
        raise HTTPException(status_code=403, detail="图片不在此分享教程中")

    from app import bookgraph

    raw, content_type = await bookgraph.fetch_book_image_bytes(str(book_id), str(block_id))
    return Response(
        content=raw,
        media_type=content_type,
        headers={
            "Cache-Control": "public, max-age=3600",
            "Content-Disposition": f'inline; filename="{block_id}"',
        },
    )


@router.post("/tutorials/{token}/revoke")
@router.post("/articles/{token}/revoke")
def revoke_share(
    token: str,
    user: UserCtx = Depends(current_user),
) -> dict[str, Any]:
    tok = token.strip()
    with learn_db() as conn:
        row = conn.execute(
            "SELECT created_by, revoked_at FROM tutorial_shares WHERE token = %s",
            (tok,),
        ).fetchone()
        table = "tutorial_shares"
        if not row:
            row = conn.execute(
                "SELECT created_by, revoked_at FROM article_shares WHERE token = %s",
                (tok,),
            ).fetchone()
            table = "article_shares"
        if not row:
            raise HTTPException(status_code=404, detail="分享不存在")
        if str(row["created_by"]) != str(user.id):
            raise HTTPException(status_code=403, detail="仅作者可撤销")
        if row.get("revoked_at"):
            return {"ok": True, "already": True}
        conn.execute(
            f"UPDATE {table} SET revoked_at = now() WHERE token = %s",
            (tok,),
        )
    return {"ok": True}
