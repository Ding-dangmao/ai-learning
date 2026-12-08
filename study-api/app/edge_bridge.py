"""
Compat layer: supabase.functions.invoke → study-api.

FE still calls /study-api/pg/functions/v1/{name}; we handle generation
here with DeepSeek/OpenAI instead of dead Supabase Edge.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Awaitable, Callable
from uuid import UUID

from fastapi import HTTPException, Response
from fastapi.responses import JSONResponse
from psycopg.types.json import Json

from app.auth import UserCtx
from app.db import learn_db
from app import llm
from app import mastery_bridge

Handler = Callable[[dict[str, Any], UserCtx], Awaitable[Any]]
_log = logging.getLogger("edge_bridge")

# path/chapter pack cache: key -> (monotonic_ts, pack_dict_or_reserve, figures)
_BOOK_RESERVE_CACHE: dict[str, tuple[float, Any, list[dict[str, str]]]] = {}
# One in-process lock per path so parallel step gens share one orchestration build.
_ORCH_BUILD_LOCKS: dict[str, asyncio.Lock] = {}
_ORCH_BUILD_GUARD = asyncio.Lock()
# Negative cache: a failed orchestration build must not be retried once per step.
_ORCH_FAIL: dict[str, tuple[float, int, str]] = {}
_ORCH_FAIL_GUARD = asyncio.Lock()
_ORCH_FAIL_TTL = 1800.0
_ORCH_FAIL_MAX = 3


def _json_safe(value: Any) -> Any:
    """Make DB rows (UUID / datetime / Decimal) JSON-serializable."""
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    if hasattr(value, "keys") and hasattr(value, "__getitem__"):
        # psycopg Row / mapping
        try:
            return {str(k): _json_safe(value[k]) for k in value.keys()}
        except Exception:
            pass
    return str(value)


def _json(data: Any, status: int = 200) -> Response:
    return JSONResponse(content=_json_safe(data), status_code=status)


def _err(msg: str, status: int = 500, **extra: Any) -> Response:
    return _json({"error": msg, **extra}, status=status)


# ── generate-learning-content ─────────────────────────────────────────


async def _learning_content(body: dict[str, Any], user: UserCtx) -> Response:
    if body.get("cancelPlan"):
        return _json({"ok": True, "cancelled": True})

    ve = body.get("visualExplainer")
    if ve in ("propose", "build"):
        return await _visual_explainer(body, ve)

    if body.get("generateQuestions"):
        return await _gen_questions(body)

    if body.get("generatePlan"):
        try:
            return await _gen_plan(body, user)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001
            _log.exception("generatePlan failed path=%s: %s", body.get("pathId"), exc)
            return _err(f"Outline generation failed: {type(exc).__name__}: {str(exc)[:200]}", 500)

    return await _gen_step(body, user)


def _shanghai_day() -> str:
    from zoneinfo import ZoneInfo

    return datetime.now(ZoneInfo("Asia/Shanghai")).date().isoformat()


def _consume_daily_tutorial_slot(user_id: str, path_id: str, limit: int = 10) -> dict[str, Any]:
    """Idempotent path-level daily quota (same path never charges twice)."""
    day = _shanghai_day()
    with learn_db() as conn:
        already = conn.execute(
            "SELECT path_id FROM user_tutorial_quota_paths WHERE path_id = %s::uuid",
            (path_id,),
        ).fetchone()
        used_row = conn.execute(
            "SELECT count FROM user_daily_article_quota "
            "WHERE user_id = %s::uuid AND day = %s::date",
            (user_id, day),
        ).fetchone()
        used = int((used_row or {}).get("count") or 0)
        if already:
            return {"allowed": True, "used": used, "limit": limit, "consumed": False}
        if used >= limit:
            return {
                "allowed": False,
                "used": used,
                "limit": limit,
                "consumed": False,
                "code": "DAILY_ARTICLE_LIMIT",
            }
        try:
            conn.execute(
                "INSERT INTO user_tutorial_quota_paths (path_id, user_id, day) "
                "VALUES (%s::uuid, %s::uuid, %s::date)",
                (path_id, user_id, day),
            )
        except Exception as exc:
            if "unique" in str(exc).lower() or "duplicate" in str(exc).lower():
                return {"allowed": True, "used": used, "limit": limit, "consumed": False}
            raise
        if used_row:
            conn.execute(
                "UPDATE user_daily_article_quota SET count = count + 1, updated_at = now() "
                "WHERE user_id = %s::uuid AND day = %s::date",
                (user_id, day),
            )
            used = used + 1
        else:
            conn.execute(
                "INSERT INTO user_daily_article_quota (user_id, day, count, updated_at) "
                "VALUES (%s::uuid, %s::date, 1, now()) "
                "ON CONFLICT (user_id, day) DO UPDATE SET count = user_daily_article_quota.count + 1, "
                "updated_at = now()",
                (user_id, day),
            )
            used = used + 1
        return {"allowed": True, "used": used, "limit": limit, "consumed": True}


async def _load_path_book_context(path_id: str | None) -> dict[str, Any] | None:
    if not path_id:
        return None
    with learn_db() as conn:
        row = conn.execute(
            "SELECT bookgraph_book_id, selected_entity_ids, pack_snapshot_meta "
            "FROM learning_path_book_context WHERE path_id = %s::uuid",
            (path_id,),
        ).fetchone()
    if not row or not row.get("bookgraph_book_id"):
        return None
    meta = row.get("pack_snapshot_meta") or {}
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except Exception:
            meta = {}
    if not isinstance(meta, dict):
        meta = {}
    return {
        "bookgraph_book_id": str(row["bookgraph_book_id"]),
        "selected_entity_ids": list(row.get("selected_entity_ids") or []),
        "selected_chapter_ids": list(meta.get("selected_chapter_ids") or []),
        "selected_chapter_titles": list(meta.get("selected_chapter_titles") or []),
        "curriculum_track": meta.get("curriculum_track"),
        "user_prompt": meta.get("user_prompt"),
        "teaching_orchestration": meta.get("teaching_orchestration")
        if isinstance(meta.get("teaching_orchestration"), dict)
        else None,
        "teaching_orchestration_error": meta.get("teaching_orchestration_error")
        if isinstance(meta.get("teaching_orchestration_error"), dict)
        else None,
    }


def _save_teaching_orchestration(path_id: str | None, orchestration: dict[str, Any]) -> None:
    """Merge teaching_orchestration into learning_path_book_context.pack_snapshot_meta."""
    if not path_id or not isinstance(orchestration, dict):
        return
    try:
        safe = _json_safe(orchestration)
        with learn_db() as conn:
            row = conn.execute(
                "SELECT pack_snapshot_meta FROM learning_path_book_context WHERE path_id = %s",
                (str(path_id),),
            ).fetchone()
            if not row:
                _log.warning(
                    "teaching_orchestration not saved: no book_context for path=%s",
                    path_id,
                )
                return
            meta = row.get("pack_snapshot_meta") or {}
            if isinstance(meta, str):
                try:
                    meta = json.loads(meta)
                except Exception:
                    meta = {}
            if not isinstance(meta, dict):
                meta = {}
            meta["teaching_orchestration"] = safe
            meta["teaching_orchestration_at"] = datetime.now(timezone.utc).isoformat()
            conn.execute(
                """
                UPDATE learning_path_book_context
                SET pack_snapshot_meta = %s, updated_at = now()
                WHERE path_id = %s
                """,
                (Json(meta), str(path_id)),
            )
            _log.info(
                "saved teaching_orchestration path=%s version=%s steps=%s ledger=%s",
                path_id,
                safe.get("version"),
                len(safe.get("steps") or []) if isinstance(safe.get("steps"), list) else 0,
                len(safe.get("figure_ledger") or [])
                if isinstance(safe.get("figure_ledger"), list)
                else 0,
            )
    except Exception:
        _log.exception("failed to save teaching_orchestration path=%s", path_id)
        return


async def _orch_lock_for(path_id: str) -> asyncio.Lock:
    async with _ORCH_BUILD_GUARD:
        lock = _ORCH_BUILD_LOCKS.get(path_id)
        if lock is None:
            lock = asyncio.Lock()
            _ORCH_BUILD_LOCKS[path_id] = lock
        return lock


def _orch_has_figure_alloc(orch: dict[str, Any] | None) -> bool:
    if not isinstance(orch, dict):
        return False
    steps = orch.get("steps")
    if not isinstance(steps, list) or not steps:
        return False
    # v2 ledger, or any step already carrying figures_assigned
    if isinstance(orch.get("figure_ledger"), list):
        return True
    return any(
        isinstance(s, dict) and isinstance(s.get("figures_assigned"), list) and s.get("figures_assigned")
        for s in steps
    )


def _orch_fail_marker(
    path_id: str,
    ctx: dict[str, Any] | None,
) -> tuple[float, int, str] | None:
    """Merge the in-memory and persisted failure markers (latest attempt wins)."""
    best: tuple[float, int, str] | None = None
    mem = _ORCH_FAIL.get(str(path_id))
    if mem:
        best = mem
    persisted = (ctx or {}).get("teaching_orchestration_error")
    if isinstance(persisted, dict):
        try:
            at = float(persisted.get("at") or 0)
        except (TypeError, ValueError):
            at = 0.0
        try:
            attempts = int(persisted.get("attempts") or 1)
        except (TypeError, ValueError):
            attempts = 1
        cand = (at, attempts, str(persisted.get("error") or "")[:200])
        if best is None or cand[0] >= best[0]:
            best = cand
    return best


def _orch_fail_is_fresh(marker: tuple[float, int, str] | None) -> bool:
    if not marker:
        return False
    at, attempts, _ = marker
    if attempts >= _ORCH_FAIL_MAX:
        return True
    return (time.time() - at) < _ORCH_FAIL_TTL


def _patch_orch_meta(
    path_id: str | None,
    *,
    set_fields: dict[str, Any] | None = None,
    drop_fields: list[str] | None = None,
) -> None:
    """Merge fields into learning_path_book_context.pack_snapshot_meta."""
    if not path_id:
        return
    try:
        with learn_db() as conn:
            row = conn.execute(
                "SELECT pack_snapshot_meta FROM learning_path_book_context "
                "WHERE path_id = %s",
                (str(path_id),),
            ).fetchone()
            if not row:
                return
            meta = row.get("pack_snapshot_meta") or {}
            if isinstance(meta, str):
                try:
                    meta = json.loads(meta)
                except Exception:
                    meta = {}
            if not isinstance(meta, dict):
                meta = {}
            for key in drop_fields or []:
                meta.pop(key, None)
            if set_fields:
                meta.update(_json_safe(set_fields))
            conn.execute(
                "UPDATE learning_path_book_context "
                "SET pack_snapshot_meta = %s, updated_at = now() "
                "WHERE path_id = %s",
                (Json(meta), str(path_id)),
            )
    except Exception:  # noqa: BLE001
        _log.exception("failed to patch book_context meta path=%s", path_id)


def _save_orch_failure(path_id: str | None, error: str) -> None:
    """Remember a failed orchestration build so steps stop retrying it."""
    if not path_id:
        return
    key = str(path_id)
    prev = _ORCH_FAIL.get(key)
    attempts = (prev[1] if prev else 0) + 1
    _ORCH_FAIL[key] = (time.time(), attempts, str(error)[:200])
    _patch_orch_meta(
        key,
        set_fields={
            "teaching_orchestration_error": {
                "at": time.time(),
                "attempts": attempts,
                "error": str(error)[:200],
            }
        },
    )
    _log.warning(
        "orchestration failure cached path=%s attempts=%s err=%s",
        key,
        attempts,
        str(error)[:160],
    )


def _clear_orch_failure(path_id: str | None) -> None:
    if not path_id:
        return
    key = str(path_id)
    _ORCH_FAIL.pop(key, None)
    _patch_orch_meta(key, drop_fields=["teaching_orchestration_error"])


async def _ensure_teaching_orchestration(
    path_id: str | None,
    *,
    topic: str,
    lang_name: str,
) -> dict[str, Any] | None:
    """Build+persist draft→integrate figure allocation if missing (parallel-safe)."""
    if not path_id:
        return None
    ctx = await _load_path_book_context(path_id)
    orch = (ctx or {}).get("teaching_orchestration")
    if _orch_has_figure_alloc(orch if isinstance(orch, dict) else None):
        return orch if isinstance(orch, dict) else None
    marker = _orch_fail_marker(str(path_id), ctx)
    if _orch_fail_is_fresh(marker):
        _log.info(
            "orchestration negative-cache hit path=%s attempts=%s",
            path_id,
            marker[1] if marker else 0,
        )
        return orch if isinstance(orch, dict) else None

    lock = await _orch_lock_for(str(path_id))
    async with lock:
        ctx = await _load_path_book_context(path_id)
        orch = (ctx or {}).get("teaching_orchestration")
        if _orch_has_figure_alloc(orch if isinstance(orch, dict) else None):
            return orch if isinstance(orch, dict) else None
        marker = _orch_fail_marker(str(path_id), ctx)
        if _orch_fail_is_fresh(marker):
            return orch if isinstance(orch, dict) else None

        book_id = str((ctx or {}).get("bookgraph_book_id") or "").strip()
        if not book_id:
            return orch if isinstance(orch, dict) else None

        with learn_db() as conn:
            rows = conn.execute(
                "SELECT title, content FROM learning_steps "
                "WHERE path_id = %s ORDER BY order_index",
                (str(path_id),),
            ).fetchall()
        steps = [
            {
                "title": str(r.get("title") or ""),
                "description": str(r.get("content") or ""),
            }
            for r in rows
        ]
        if len(steps) < 2:
            return orch if isinstance(orch, dict) else None

        from app import bookgraph
        from app.teaching_contract import build_teaching_orchestration

        chapter_ids = list((ctx or {}).get("selected_chapter_ids") or [])
        titles = list((ctx or {}).get("selected_chapter_titles") or [])
        figures: list[dict[str, str]] = []
        reserve_block = ""
        try:
            pack = await bookgraph.fetch_knowledge_pack(
                book_id,
                {
                    "page": 1,
                    "page_size": 40,
                    "chapter_ids": chapter_ids,
                    "selected_chapter_titles": titles,
                    "include_evidence": True,
                    "include_images": True,
                    "images_max": 80,
                    "include_code_snippets": False,
                },
            )
            if isinstance(pack, dict):
                raw_images = pack.get("images")
                if isinstance(raw_images, list):
                    raw_images = bookgraph.diversify_pack_images(raw_images)
                    figures = bookgraph.normalize_figures(raw_images, book_id=book_id)
                reserve = bookgraph.format_knowledge_reserve(pack, max_chars=12000)
                reserve_block = bookgraph.book_reserve_prompt_block(reserve)
        except Exception as exc:  # noqa: BLE001
            _log.warning("ensure orch pack failed path=%s: %s", path_id, exc)

        try:
            built = await build_teaching_orchestration(
                llm=llm,
                topic=topic or str((ctx or {}).get("title") or "教材学习"),
                steps=steps,
                reserve_block=reserve_block,
                lang_name=lang_name,
                figures=figures,
            )
        except Exception as exc:  # noqa: BLE001
            _log.exception("ensure orch build failed path=%s: %s", path_id, exc)
            _save_orch_failure(str(path_id), str(exc))
            return orch if isinstance(orch, dict) else None

        if built and isinstance(built.get("steps"), list):
            _save_teaching_orchestration(str(path_id), built)
            _clear_orch_failure(str(path_id))
            return built
        _save_orch_failure(str(path_id), "empty orchestration")
        return orch if isinstance(orch, dict) else None


async def _book_reserve_for_plan(
    body: dict[str, Any],
) -> tuple[str, str | None, list[dict[str, str]]]:
    from app import bookgraph

    book_id = (
        body.get("bookgraph_book_id")
        or body.get("bookId")
        or body.get("book_id")
        or ""
    )
    book_id = str(book_id).strip() or None
    chapter_ids = (
        body.get("chapter_ids")
        or body.get("selected_chapter_ids")
        or body.get("selectedChapterIds")
        or []
    )
    titles = (
        body.get("selected_chapter_titles")
        or body.get("selectedChapterTitles")
        or []
    )
    focus = body.get("focus_entity_ids") or body.get("selected_entity_ids") or []
    if not book_id:
        return "", None, []
    try:
        pack = await bookgraph.fetch_knowledge_pack(
            book_id,
            {
                "page": 1,
                "page_size": 40,
                "focus_entity_ids": focus,
                "chapter_ids": chapter_ids,
                "selected_chapter_titles": titles,
                "include_evidence": True,
                "include_images": True,
                "images_max": 80,
                "include_code_snippets": True,
            },
        )
        figures: list[dict[str, str]] = []
        if isinstance(pack, dict):
            raw_images = pack.get("images")
            if isinstance(raw_images, list):
                raw_images = bookgraph.diversify_pack_images(raw_images)
                figures = bookgraph.normalize_figures(raw_images, book_id=book_id)
        reserve = bookgraph.format_knowledge_reserve(pack, max_chars=14000)
        return bookgraph.book_reserve_prompt_block(reserve), book_id, figures
    except Exception as exc:  # noqa: BLE001
        return (
            (
                f"\n\n===== TEXTBOOK KNOWLEDGE RESERVE =====\n"
                f"BookGraph bridge error: {exc}\n===== END RESERVE =====\n"
            ),
            book_id,
            [],
        )


def _distinct_figure_clusters(figures: list[dict[str, str]] | None) -> int:
    """Count visually distinct figure clusters (same object_identity = one cluster)."""
    from app import bookgraph

    seen: set[str] = set()
    for f in figures or []:
        if not isinstance(f, dict):
            continue
        try:
            key = str(bookgraph._image_object_cluster(f) or "")
        except Exception:  # noqa: BLE001
            key = ""
        if not key:
            key = str(f.get("object_identity") or f.get("caption") or f.get("block_id") or "")
        if key:
            seen.add(key[:120])
    return len(seen)


async def _book_reserve_for_step(
    *,
    path_id: str | None,
    title: str,
    description: str,
    body: dict[str, Any],
    avoid_figure_ids: set[str] | None = None,
) -> tuple[str, str, list[dict[str, str]], str]:
    """Return (stable_block, volatile_block, normalized_figures, book_id).

    The stable block is byte-identical across steps and turns of one path so it
    can hit provider prefix caching; volatile carries focus + used-figure hints.
    """
    from app import bookgraph

    ctx = await _load_path_book_context(path_id)
    book_id = (
        body.get("bookgraph_book_id")
        or (ctx or {}).get("bookgraph_book_id")
        or ""
    )
    book_id = str(book_id).strip()
    if not book_id:
        return "", "", [], ""
    chapter_ids = (
        body.get("chapter_ids")
        or (ctx or {}).get("selected_chapter_ids")
        or []
    )
    titles = (
        body.get("selected_chapter_titles")
        or (ctx or {}).get("selected_chapter_titles")
        or []
    )
    query = f"{title} {description}".strip()[:400] or title
    # Cache pack by book+chapters (shared across parallel steps); format per step.
    pack_key = f"pack:{book_id}:{','.join(str(c) for c in chapter_ids)}"
    # Pull a wider, diversified catalog so steps are not stuck on 图1-1..1-6.
    images_max = 36 if len(chapter_ids) >= 2 else 28
    try:
        pack_like: dict[str, Any] = {}
        cached_pack = _BOOK_RESERVE_CACHE.get(pack_key)
        if cached_pack and (time.time() - cached_pack[0]) < 180:
            pack_like = cached_pack[1]  # type: ignore[assignment]
        if not isinstance(pack_like, dict) or not pack_like:
            pack_like = {}
            if chapter_ids:
                chapter_pack = await bookgraph.fetch_knowledge_pack(
                    book_id,
                    {
                        "page": 1,
                        "page_size": 12,
                        "chapter_ids": chapter_ids,
                        "selected_chapter_titles": titles,
                        "include_evidence": False,
                        "units_per_entity": 2,
                        "include_code_snippets": False,
                        "include_images": True,
                        "images_max": images_max,
                    },
                )
                if isinstance(chapter_pack, dict):
                    pack_like = chapter_pack
            if not pack_like:
                data = await bookgraph.retrieve_in_book(
                    book_id,
                    query,
                    {
                        "chapter_ids": chapter_ids,
                        "include_code_snippets": False,
                        "include_images": True,
                        "images_max": images_max,
                    },
                )
                pack_like = data if isinstance(data, dict) else {}
            if not pack_like.get("book_id"):
                pack_like["book_id"] = book_id
            if isinstance(pack_like.get("images"), list):
                pack_like["images"] = bookgraph.diversify_pack_images(pack_like["images"])
            _BOOK_RESERVE_CACHE[pack_key] = (time.time(), pack_like, [])  # type: ignore[arg-type]
            if len(_BOOK_RESERVE_CACHE) > 64:
                for k, _ in sorted(
                    _BOOK_RESERVE_CACHE.items(), key=lambda kv: kv[1][0]
                )[:16]:
                    _BOOK_RESERVE_CACHE.pop(k, None)
        raw_images = pack_like.get("images")
        if isinstance(raw_images, list):
            raw_images = bookgraph.diversify_pack_images(raw_images)
        figures = bookgraph.normalize_figures(raw_images, book_id=book_id)
        # Annotate step focus so the model plans against multi-chapter scope.
        pack_for_prompt = dict(pack_like)
        pack_for_prompt["images"] = raw_images if isinstance(raw_images, list) else pack_like.get("images")
        pack_for_prompt["_step_focus"] = query
        if avoid_figure_ids:
            pack_for_prompt["_avoid_figure_ids"] = sorted(avoid_figure_ids)
        # One contiguous reserve block per step (restores the older, richer prompt
        # layout: step focus + used-figure hints live inside the textbook block).
        stable_pack = dict(pack_for_prompt)
        stable_reserve = bookgraph.format_knowledge_reserve(
            stable_pack,
            max_chars=14000,
            include_step_focus=True,
            mark_avoid=True,
        )
        block = bookgraph.book_reserve_prompt_block(stable_reserve)
        return block, "", figures, book_id
    except Exception as exc:  # noqa: BLE001
        _log.warning("step reserve failed book=%s: %s", book_id, exc)
        # Never feed an error string into the prompt as if it were textbook data.
        return "", "", [], book_id


async def _gen_plan(body: dict[str, Any], user: UserCtx) -> Response:
    topic = (body.get("topic") or "").strip()
    if not topic:
        return _err("Missing required topic parameter", 400)
    path_id = body.get("pathId") or body.get("path_id")
    if path_id:
        quota = _consume_daily_tutorial_slot(user.id, str(path_id))
        if not quota.get("allowed"):
            return _json(
                {
                    "error": f"Daily tutorial limit reached ({quota.get('limit')}/day). Try again after reset.",
                    "code": "DAILY_ARTICLE_LIMIT",
                    "limit": quota.get("limit"),
                    "used": quota.get("used"),
                },
                429,
            )

    lang, lang_name = llm.lang_pair(body)
    revision = (body.get("outline_revision") or "").strip()
    user_prompt = (body.get("user_prompt") or "").strip()
    track = (body.get("curriculum_track") or "").strip()
    t_start = time.time()
    prefs = _resolve_step_preferences(
        body,
        path_id=str(path_id) if path_id else None,
        user_id=user.id,
    )
    personalization = _personalization_prompt(prefs, topic=topic)

    t0 = time.time()
    reserve_block, book_id, plan_figures = await _book_reserve_for_plan(body)
    _log.info(
        "plan reserve path=%s %.1fs chars=%d figures=%d book=%s",
        path_id, time.time() - t0, len(reserve_block or ""), len(plan_figures or []), book_id,
    )

    extra = ""
    if user_prompt:
        extra += f'\nLearner prompt (highest priority):\n"""{user_prompt}"""\n'
    if revision:
        extra += f'\nOutline revision request:\n"""{revision}"""\n'
    if track:
        extra += f"\nCurriculum track: {track}\n"
    if personalization:
        extra += f"\n{personalization}\n"
    if reserve_block:
        extra += reserve_block
        extra += (
            "\nWhen textbook knowledge reserve is provided: prioritize the learning-plan topic; "
            "use book bias for orientation; use chapter/section summaries for paragraph grounding; "
            "stay consistent with entity terminology; note available figures for later step tutorials.\n"
        )
    if prefs.get("content_length") == "comprehensive":
        extra += (
            "\nLearner asked for comprehensive coverage: each step description should "
            "hint at deep coverage (examples, caveats, practice) for later long-form tutorials.\n"
        )

    try:
        parsed = await asyncio.wait_for(
            llm.chat_json(
                [
                    {
                        "role": "system",
                        "content": (
                            f"You are an expert curriculum designer. Write all text in {lang_name}. "
                            "Honor learner personalization preferences for tone, depth, and example style. "
                            "Return valid JSON only with exactly 10 distinct steps."
                            + (
                                ""
                                if _is_technical_topic(topic)
                                else " This subject is not computer science: do not mention code, "
                                "programming languages, libraries or source files in any step."
                            )
                        ),
                    },
                    {
                        "role": "user",
                        "content": f"""Create a focused 10-step learning plan for "{topic}".
Each step needs a unique title (5-7 words) and description (2-3 sentences).
{extra}
JSON shape:
{{"steps":[{{"title":"...","description":"..."}}]}}""",
                    },
                ],
                max_tokens=6000,
                # Outline is a short 10-step JSON: the fast model returns it in ~6s
                # vs ~45s on the reasoning model, and truncation-retry storms on the
                # slow model were what made plan generation look stuck. Override via
                # OPENAI_MODEL_OUTLINE if a heavier model is ever needed.
                model=os.environ.get("OPENAI_MODEL_OUTLINE") or None,
            ),
            timeout=210.0,
        )
    except asyncio.TimeoutError:
        _log.warning("plan outline timed out path=%s after 210s", path_id)
        return _err("Outline generation timed out; please retry", 504)
    _log.info("plan outline path=%s %.1fs total=%.1fs", path_id, time.time() - t0, time.time() - t_start)
    steps = parsed.get("steps") or []
    if len(steps) < 5:
        return _err("Insufficient learning plan generated", 500, steps=steps)
    steps = steps[:10]

    teaching_orchestration = None
    # Book-grounded paths: drafts pick figures → integrate allocates (anti-repeat).
    if (book_id or body.get("bookgraph_book_id")) and len(steps) >= 2:
        t_orch = time.time()
        try:
            from app.teaching_contract import build_teaching_orchestration

            # The outline is the critical path; the teaching contract is an
            # optimisation. Bound it so a slow/truncated integrate can never leave
            # the plan request hanging for many minutes (it is re-built lazily for
            # step generation, so returning the outline alone is safe).
            teaching_orchestration = await asyncio.wait_for(
                build_teaching_orchestration(
                    llm=llm,
                    topic=topic,
                    steps=steps,
                    reserve_block=reserve_block or "",
                    lang_name=str(lang_name),
                    figures=plan_figures,
                ),
                timeout=150.0,
            )
            _log.info(
                "plan orchestration path=%s %.1fs ok=%s",
                path_id, time.time() - t_orch, bool(teaching_orchestration),
            )
            if teaching_orchestration and path_id:
                _save_teaching_orchestration(str(path_id), teaching_orchestration)
                _clear_orch_failure(str(path_id))
            elif teaching_orchestration and not path_id:
                _log.warning("teaching_orchestration built but pathId missing; not saved")
            elif not teaching_orchestration:
                _log.warning("teaching_orchestration returned empty for topic=%s", topic[:80])
                _save_orch_failure(str(path_id) if path_id else None, "empty orchestration")
        except asyncio.TimeoutError:
            _log.warning(
                "teaching_orchestration timed out after %.0fs path=%s; returning outline only",
                time.time() - t_orch, path_id,
            )
            _save_orch_failure(str(path_id) if path_id else None, "orchestration timeout")
            teaching_orchestration = None
        except Exception as exc:  # noqa: BLE001
            _log.exception("teaching_orchestration failed: %s", exc)
            teaching_orchestration = {"error": str(exc)[:200], "version": 0}
            _save_orch_failure(str(path_id) if path_id else None, str(exc))

    _log.info(
        "plan done path=%s steps=%d total=%.1fs",
        path_id, len(steps), time.time() - t_start,
    )
    return _json(
        {
            "steps": steps,
            "bookgraph_book_id": book_id or body.get("bookgraph_book_id") or None,
            "applied_preferences": prefs,
            "teaching_orchestration": teaching_orchestration,
        }
    )


async def _gen_questions(body: dict[str, Any]) -> Response:
    content = body.get("content") or ""
    topic = body.get("topic") or ""
    title = body.get("title") or topic
    if not content or not topic:
        return _err("Missing required content or topic parameters", 400)
    lang, lang_name = llm.lang_pair(body)
    try:
        parsed = await llm.chat_json(
            [
                {
                    "role": "system",
                    "content": f"Generate questions in {lang_name}. JSON only.",
                },
                {
                    "role": "user",
                    "content": (
                        f'Topic: "{topic}"\nTitle: "{title}"\n\nContent:\n'
                        f"{content[:4000]}\n\n"
                        'Generate 5 questions. Return {"questions":["...?"]}'
                    ),
                },
            ],
            max_tokens=1200,
        )
        qs = parsed.get("questions") or []
        if isinstance(qs, list) and qs:
            return _json({"questions": [str(q) for q in qs[:5]]})
    except HTTPException:
        pass
    if lang == "zh":
        fb = [
            f"{title} 中有哪些核心概念？",
            f"{title} 如何应用到实际场景？",
            f"实践 {title} 时可能遇到哪些挑战？",
            f"如何进一步拓展 {title}？",
            f"{title} 与 {topic} 其他领域有哪些联系？",
        ]
    else:
        fb = [
            f"What are the key concepts of {title}?",
            f"How does {title} apply in practice?",
            f"What challenges arise with {title}?",
            f"How could {title} be extended?",
            f"How does {title} connect to {topic}?",
        ]
    return _json({"questions": fb})


_PREF_KEYS = (
    "content_style",
    "content_length",
    "content_complexity",
    "preferred_examples",
    "learning_approach",
    "code_language",
)

_WORD_TARGETS = {
    # Chinese characters (字). The learner's content_length choice is the only
    # authority; figures/chapters only scale this band proportionally.
    "brief": (900, 1600, 4500),
    "standard": (1800, 3000, 7500),
    "detailed": (2800, 4500, 10500),
    "comprehensive": (3800, 6000, 14000),
}


def _pick_prefs(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, str] = {}
    for key in _PREF_KEYS:
        val = raw.get(key)
        if val is None or val == "":
            continue
        out[key] = str(val)
    return out


def _resolve_step_preferences(
    body: dict[str, Any],
    *,
    path_id: str | None,
    user_id: str,
) -> dict[str, str]:
    """Preference priority (later wins):

    1. User profile defaults
    2. Explicit user selection in the request (stylePreferences / body keys)
    3. Tutorial/path preferences on ``learning_paths`` (highest)

    Tutorial-special settings (path row, curriculum track written at claim/rebuild)
    therefore beat a later sidebar click unless the path is rebuilt/synced.
    """
    prefs: dict[str, str] = {}
    path_prefs: dict[str, str] = {}
    with learn_db() as conn:
        if user_id:
            profile = conn.execute(
                "SELECT default_content_style, default_content_length, "
                "default_content_complexity, default_preferred_examples, "
                "default_learning_approach, default_code_language "
                "FROM user_profiles WHERE user_id = %s::uuid",
                (user_id,),
            ).fetchone()
            if profile:
                prefs.update(
                    _pick_prefs(
                        {
                            "content_style": profile.get("default_content_style"),
                            "content_length": profile.get("default_content_length"),
                            "content_complexity": profile.get("default_content_complexity"),
                            "preferred_examples": profile.get("default_preferred_examples"),
                            "learning_approach": profile.get("default_learning_approach"),
                            "code_language": profile.get("default_code_language"),
                        }
                    )
                )
        if path_id:
            path_row = conn.execute(
                "SELECT content_style, content_length, content_complexity, "
                "preferred_examples, learning_approach, code_language "
                "FROM learning_paths WHERE id = %s::uuid",
                (path_id,),
            ).fetchone()
            if path_row:
                path_prefs = _pick_prefs(path_row)
    # An explicit choice in this request (sidebar / adjuster / wizard payload) is
    # the learner's latest intent and must win over the value stored on the path
    # at creation time — otherwise switching style in the UI appears to do nothing.
    explicit = _pick_prefs(body.get("stylePreferences") or body.get("preferences"))
    explicit.update(_pick_prefs({k: body.get(k) for k in _PREF_KEYS}))
    explicit.update(
        _pick_prefs(
            body.get("tutorialPreferences")
            or body.get("pathPreferences")
            or body.get("tutorial_preferences")
        )
    )
    # Path values fill only the keys this request did not specify.
    prefs.update(path_prefs)
    prefs.update(explicit)
    # Computing-only key: drop it for medicine/finance/humanities so neither the
    # prompt nor the echoed applied_preferences suggests code examples.
    topic = body.get("topic")
    if topic and not _is_technical_topic(topic):
        prefs.pop("code_language", None)
    return prefs


def _word_count_target(
    prefs: dict[str, str],
    *,
    has_figures: bool = False,
    chapter_count: int = 1,
) -> tuple[int, int, int]:
    """Return (word_min, word_max, max_tokens).

    The learner's ``content_length`` decides the band. Figures and multi-chapter
    scope only scale it proportionally (a handful of extra 字 of explanation per
    figure) instead of overriding it — an 800-1400 brief must stay brief even
    when the step has textbook figures.
    """
    length = str(prefs.get("content_length") or "standard").lower()
    # Aliases
    if length in {"concise", "short"}:
        length = "brief"
    if length in {"in-depth", "thorough", "long"}:
        length = "comprehensive"
    wmin, wmax, tokens = _WORD_TARGETS.get(length, _WORD_TARGETS["standard"])
    scale = 1.0
    if has_figures:
        scale *= 1.25
    if int(chapter_count or 1) >= 2:
        scale *= 1.1
    wmin = int(wmin * scale)
    wmax = int(wmax * scale)
    # Absolute anti-stub guard only; never a substitute for the preference band.
    wmin = max(wmin, 600)
    wmax = max(wmax, wmin + 400)
    tokens = max(int(wmax * 2.2), tokens)
    return wmin, wmax, tokens


# Subjects where source code is never the right teaching device. A denylist is
# deliberately used instead of an allowlist: a technical topic that fails to match
# a keyword keeps its code preferences, while medicine/law/humanities lose them.
_NON_TECH_ZH_HINTS = (
    "病理", "医学", "临床", "解剖", "生理", "药理", "护理", "内科", "外科",
    "中医", "诊断", "影像学", "流行病", "卫生", "口腔", "药学",
    "法律", "法学", "民法", "刑法", "宪法", "诉讼", "合同", "判例",
    "历史学", "史料", "朝代", "哲学", "文学", "语言学", "社会学", "心理", "教育", "艺术",
    "音乐", "美术", "体育", "新闻", "传播", "考古", "宗教",
    "经济", "金融", "会计", "财务", "投资", "股票", "证券", "基金", "操盘",
    "营收", "财报", "估值", "并购", "利息", "汇率",
    "营销", "人力", "管理学", "战略", "供应链",
    "生物", "化学", "物理", "地质", "地理", "建筑", "天文", "气象",
    "农业", "园艺", "畜牧", "营养",
)
_NON_TECH_EN_RE = re.compile(
    r"\b(?:medicine|medical|pathology|anatomy|clinical|pharmacology|nursing|"
    r"surgery|diagnosis|law|legal|jurisprudence|history|philosophy|literature|"
    r"linguistics|sociology|psychology|education|art|music|archaeology|"
    r"economics|finance|accounting|investment|stock|trading|marketing|"
    r"biology|chemistry|physics|geology|geography)\b",
    re.IGNORECASE,
)


def _is_technical_topic(topic: Any) -> bool:
    """Whether code examples are appropriate for this material.

    Conservative by design: only clearly non-computing disciplines (medicine,
    law, finance, humanities, natural sciences…) return False, so a computing
    topic never loses its code preferences just because a keyword is missing.
    """
    text = str(topic or "").strip()
    if not text:
        return False
    if any(hint in text for hint in _NON_TECH_ZH_HINTS):
        return False
    return not _NON_TECH_EN_RE.search(text)


def _personalization_prompt(prefs: dict[str, str], *, topic: Any = None) -> str:
    if not prefs:
        return ""
    technical = _is_technical_topic(topic)
    parts: list[str] = ["**Personalization Context:**"]
    style_map = {
        "conversational": "Write in a friendly, conversational tone",
        "formal": "Use a formal, academic writing style",
        "technical": "Focus on technical precision and terminology",
        "storytelling": "Use storytelling and narrative techniques",
        "practical": "Emphasize practical, actionable advice and real-world application",
    }
    # No hard numbers here: the explicit 字 target computed for this step is the
    # only authority. Numeric claims in both places used to fight each other and
    # pulled brief steps down to ~2400 字 with a flat structure.
    length_map = {
        "brief": "Compact but complete; still expand figure-grounded explanations",
        "standard": "Balanced depth; explain every embedded figure's meaning in depth",
        "detailed": "Rich, detailed treatment; do not compress figure-grounded sections",
        "comprehensive": "Long-form teaching is encouraged — thousands of characters are fine",
    }
    complexity_map = {
        "simplified": "Simplify concepts, avoid jargon, use analogies",
        "balanced": "Balance simplicity with depth, explain technical terms",
        "advanced": "Assume prior knowledge, use technical terminology",
        "expert": "Write for experts, dive deep into nuances",
    }
    example_map = {
        "real-world": "Use real-world scenarios; avoid long source-code dumps",
        "theoretical": "Focus on theoretical concepts and principles",
        "code-focused": "Include fenced code examples when helpful",
        "business-focused": "Use business cases and professional scenarios",
        "mixed": "Mix scenarios and concepts; code optional and short",
    }
    approach_map = {
        "hands-on": "Prefer actionable practice steps and exercises",
        "conceptual": "Prefer conceptual frameworks and mental models",
        "visual": "Prefer visual aids; when textbook figures exist, cite/embed them",
        "analytical": "Prefer analysis, comparisons, and decision criteria",
        "balanced": "Balance concept, practice, and examples",
    }
    if prefs.get("content_style"):
        parts.append(f"Writing Style: {style_map.get(prefs['content_style'], prefs['content_style'])}")
    if prefs.get("content_length"):
        parts.append(f"Content Length: {length_map.get(prefs['content_length'], prefs['content_length'])}")
    if prefs.get("content_complexity"):
        parts.append(
            f"Complexity Level: {complexity_map.get(prefs['content_complexity'], prefs['content_complexity'])}"
        )
    if prefs.get("preferred_examples"):
        examples = prefs["preferred_examples"]
        if examples in {"code-focused", "mixed"} and not technical:
            # Non-computing subject: a code example is meaningless noise here.
            parts.append(
                "Example Style: Use subject-matter scenarios, worked cases and "
                "real-world applications of this discipline. Do NOT include source "
                "code or programming syntax."
            )
        else:
            parts.append(
                f"Example Style: {example_map.get(examples, examples)}"
            )
    if prefs.get("learning_approach"):
        parts.append(
            f"Learning Approach: {approach_map.get(prefs['learning_approach'], prefs['learning_approach'])}"
        )
    if (
        technical
        and prefs.get("code_language")
        and prefs.get("preferred_examples") in {"code-focused", "mixed"}
    ):
        parts.append(f"Code Language: Prefer {prefs['code_language']}")
    if len(parts) == 1:
        return ""
    return "\n" + "\n".join(parts) + "\n"


def _count_md_embeds(text: str) -> int:
    return len(re.findall(r"!\[[^\]]*\]\([^)]+\)", text or ""))


def _han_count(text: str) -> int:
    """Chinese character count — the unit word_min/word_max are expressed in."""
    return len(re.findall(r"[\u4e00-\u9fff]", text or ""))


_UUID_IN_TEXT = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I
)
# In-process reservation so parallel step gens on one path avoid the same figures.
# bucket: block_id -> (reserved_at, owning_step_id | "")
_PATH_FIG_RESERVE: dict[str, dict[str, tuple[float, str]]] = {}
_PATH_FIG_LOCK = __import__("threading").Lock()


def _figure_ids_in_markdown(text: str) -> set[str]:
    ids: set[str] = set()
    for alt, url in re.findall(r"!\[([^\]]*)\]\(([^)]+)\)", text or ""):
        _ = alt
        found = _UUID_IN_TEXT.findall(url or "")
        if found:
            ids.add(found[-1].lower())
    return ids


def _path_used_figure_ids(
    path_id: str | None,
    *,
    exclude_step_id: str | None = None,
) -> set[str]:
    """Figures already embedded in sibling steps (+ in-flight reservations)."""
    used: set[str] = set()
    if not path_id:
        return used
    try:
        with learn_db() as conn:
            rows = conn.execute(
                "SELECT id, detailed_content FROM learning_steps WHERE path_id = %s",
                (path_id,),
            ).fetchall()
        for r in rows:
            if exclude_step_id and str(r.get("id")) == str(exclude_step_id):
                continue
            used |= _figure_ids_in_markdown(r.get("detailed_content") or "")
    except Exception:  # noqa: BLE001
        pass
    now = time.time()
    with _PATH_FIG_LOCK:
        bucket = _PATH_FIG_RESERVE.get(str(path_id)) or {}
        # Drop reservations older than 30 minutes; skip our own step's figures so
        # regenerating a step does not make it avoid what it just used.
        fresh: dict[str, tuple[float, str]] = {}
        for bid, entry in bucket.items():
            try:
                ts, owner = entry
            except (TypeError, ValueError):
                ts, owner = float(entry), ""  # legacy shape
            if now - ts >= 1800:
                continue
            if exclude_step_id and owner and str(owner) == str(exclude_step_id):
                continue
            fresh[bid] = (ts, owner)
        if fresh:
            _PATH_FIG_RESERVE[str(path_id)] = fresh
            used |= set(fresh.keys())
        elif str(path_id) in _PATH_FIG_RESERVE:
            _PATH_FIG_RESERVE.pop(str(path_id), None)
    return used


def _reserve_path_figures(
    path_id: str | None,
    ids: set[str] | list[str],
    *,
    step_id: str | None = None,
) -> None:
    if not path_id or not ids:
        return
    now = time.time()
    owner = str(step_id) if step_id else ""
    with _PATH_FIG_LOCK:
        bucket = _PATH_FIG_RESERVE.setdefault(str(path_id), {})
        for bid in ids:
            if bid:
                bucket[str(bid).lower()] = (now, owner)


_REUSE_FIG_HINT_RE = re.compile(
    r"回引|承接|前文|上[一章步节]|已介绍|已讲|如前|回顾|对照前文|再次引用"
)


def _format_prior_used_figures_block(
    figures: list[dict[str, str]],
    avoid_ids: set[str] | None,
) -> str:
    """Prompt memory: figures already embedded in earlier steps of this path."""
    avoid = {str(x).lower() for x in (avoid_ids or set()) if x}
    if not avoid:
        return ""
    lines = [
        "【前序步骤已嵌入的图 — 默认已知，禁止当新图重开讲】",
        "下列图已在前面步骤出现并讲解过。本步优先选未用过的图。",
        "若教学上必须回引同一张图：一句「承接前文图…」后必须再次嵌入该图，"
        "再只补本步新角度；禁止只口头提图号不放图；"
        "禁止重新介绍图中基础结构（例如再讲一遍三层分别是什么）。",
    ]
    n = 0
    for fig in figures:
        if not isinstance(fig, dict):
            continue
        bid = str(fig.get("block_id") or "").lower()
        if bid not in avoid:
            continue
        cap = re.sub(
            r"\s+",
            " ",
            str(fig.get("caption") or fig.get("object_identity") or "教材插图"),
        ).strip()[:100]
        teach = re.sub(
            r"\s+", " ", str(fig.get("teaching_point") or "")
        ).strip()[:120]
        num = str(fig.get("fig_num") or "").strip()
        label = f"图{num} " if num else ""
        lines.append(f"- {label}{cap}" + (f"｜已讲：{teach}" if teach else ""))
        n += 1
        if n >= 16:
            break
    return "\n".join(lines) if n else ""


def _format_selected_figure_plan(
    plan: dict[str, Any],
    usable_figures: list[dict[str, str]],
    *,
    n_min: int,
    n_max: int,
    avoid_ids: set[str] | None = None,
    focus_query: str | None = None,
) -> tuple[str, int]:
    """Validate plan figure picks against catalog; return (plan block, pick count)."""
    from app import bookgraph

    avoid = {str(x).lower() for x in (avoid_ids or set()) if x}
    focus = (focus_query or "").strip()
    by_id = {
        str(f.get("block_id") or ""): f
        for f in usable_figures
        if isinstance(f, dict) and f.get("block_id")
    }
    raw_picks = plan.get("selected_figures") if isinstance(plan, dict) else None
    if not isinstance(raw_picks, list):
        raw_picks = []
    picked: list[dict[str, str]] = []
    seen: set[str] = set()

    def _relevant(fig: dict[str, str], extra: str = "") -> bool:
        """Require context applicability + relevance floor. No focus → refuse (safer)."""
        if not focus:
            return False
        q = f"{focus}\n{extra}".strip()
        if not bookgraph.figure_context_applicable(fig, q, anchor=focus):
            return False
        if bookgraph.figure_topic_conflict(fig, q, anchor=focus):
            return False
        floor = int(getattr(bookgraph, "FIGURE_RELEVANCE_FLOOR", 45) or 45)
        return bookgraph._score_figure_for_query(fig, q, anchor=focus) >= floor

    def _wants_reuse(item: dict[str, Any] | None) -> bool:
        if not item:
            return False
        if item.get("reuse") is True:
            return True
        blob = " ".join(
            str(item.get(k) or "")
            for k in ("why", "where_in_article", "where", "teaching_use", "mode")
        )
        return bool(_REUSE_FIG_HINT_RE.search(blob))

    def _append(
        fig: dict[str, str],
        item: dict[str, Any] | None = None,
        *,
        as_reuse: bool = False,
    ) -> None:
        bid = str(fig.get("block_id") or "")
        if not bid or bid in seen:
            return
        item = item or {}
        extra = " ".join(
            str(item.get(k) or "")
            for k in ("why", "understood_teach", "understood_object", "where_in_article")
        )
        if not _relevant(fig, extra):
            return
        seen.add(bid)
        obj = str(fig.get("object_identity") or item.get("understood_object") or "")[:140]
        teach = str(fig.get("teaching_point") or item.get("understood_teach") or "")[:200]
        why = str(item.get("why") or item.get("teaching_use") or teach or obj)[:200]
        # Prefer short pedagogical embed alt over OCR walls.
        short = re.sub(r"\s+", " ", (obj or fig.get("caption") or "教材插图")).strip()[:80]
        embed = str(fig.get("embed") or "")
        url = str(fig.get("url") or "")
        if url:
            embed = f"![{short}]({url})"
        picked.append(
            {
                "block_id": bid,
                "caption": short,
                "embed": embed,
                "why": why,
                "where": str(item.get("where_in_article") or item.get("where") or "")[:120],
                "object": obj,
                "teaching": teach,
                "reuse": bool(as_reuse),
            }
        )

    # Prefer unused figures from the model plan first.
    deferred_used: list[tuple[dict[str, str], dict[str, Any]]] = []
    for item in raw_picks:
        if not isinstance(item, dict):
            continue
        bid = str(item.get("block_id") or item.get("id") or "").strip()
        fig = by_id.get(bid)
        if not fig or bid in seen:
            hint = str(item.get("caption") or item.get("fig_num") or "").strip()
            if hint:
                for cand in usable_figures:
                    cid = str(cand.get("block_id") or "")
                    if cid in seen:
                        continue
                    cap = str(cand.get("caption") or "")
                    num = str(cand.get("fig_num") or "")
                    if hint in cap or (num and (hint == num or hint in num)):
                        fig = cand
                        bid = cid
                        break
        if not fig or bid in seen:
            continue
        if bid.lower() in avoid:
            deferred_used.append((fig, item))
            continue
        _append(fig, item)
        if len(picked) >= max(n_max, n_min):
            break
    # Fill remaining slots from UNUSED figures only — never random diversity padding.
    blocked = set(seen) | avoid
    if len(picked) < n_min and focus:
        for fig in bookgraph._pick_relevant_figures(
            usable_figures,
            focus,
            used=blocked,
            limit=max(0, n_max - len(picked)),
            anchor=focus,
            min_score=int(getattr(bookgraph, "FIGURE_RELEVANCE_FLOOR", 45) or 45),
        ):
            _append(fig, {"why": "selected by teach/object relevance to this step"})
    # Already-used figures: only when the plan explicitly asks for 回引/承接,
    # and still clear relevance — never silent clone of 图1-1 into every step.
    if len(picked) < n_max:
        for fig, item in deferred_used:
            if len(picked) >= n_max:
                break
            if not _wants_reuse(item):
                continue
            _append(fig, item, as_reuse=True)
    goals = plan.get("chapter_goals") if isinstance(plan, dict) else None
    outline = plan.get("outline") if isinstance(plan, dict) else None
    angle = str((plan or {}).get("synthesis_angle") or "").strip() if isinstance(plan, dict) else ""
    lines = ["===== AUTHORING PLAN (follow closely) ====="]
    if isinstance(goals, list) and goals:
        lines.append("Chapter goals:")
        for g in goals[:8]:
            lines.append(f"- {str(g)[:200]}")
    if angle:
        lines.append(f"Synthesis angle: {angle[:280]}")
    if isinstance(outline, list) and outline:
        lines.append("Outline:")
        for o in outline[:12]:
            lines.append(f"- {str(o)[:200]}")
    if picked:
        lines.append(
            f"Selected figures ({len(picked)}; UNDERSTAND teach/object → explain → embed once):"
        )
        for i, p in enumerate(picked, 1):
            reuse_bit = (
                "\n   MODE: REUSE/CALLBACK — write one-sentence 承接前文, then PASTE "
                "the embed again so the reader sees the figure; then ONLY the new angle. "
                "FORBIDDEN: text-only '见图X/前文已展示' without re-embedding. "
                "Do NOT re-introduce the diagram basics."
                if p.get("reuse")
                else ""
            )
            lines.append(
                f"{i}. {p['caption']}\n"
                f"   object: {p['object'] or '(see caption)'}\n"
                f"   teach: {p['teaching'] or p['why']}\n"
                f"   why/where: {p['why']} | {p['where'] or 'explain then embed'}"
                f"{reuse_bit}\n"
                f"   embed: {p['embed']}"
            )
    else:
        lines.append(
            "No validated figure picks — only embed catalog figures whose teach/object match this step."
            " Prefer unused figures; do not re-embed prior-step figures as a fresh introduction."
        )
    lines.append("===== END PLAN =====")
    return "\n".join(lines), len(picked)


async def _gen_step_article_turns(
    *,
    topic: str,
    title: str,
    description: str,
    prev_title: str | None,
    step_n: int,
    total: int,
    lang_name: str,
    personalization: str,
    reserve_block: str,
    reserve_volatile: str = "",
    figures: list[dict[str, str]],
    usable_figures: list[dict[str, str]],
    book_id: str,
    has_figures: bool,
    chapter_count: int,
    n_min: int,
    n_max: int,
    word_min: int,
    word_max: int,
    max_tokens: int,
    avoid_figure_ids: set[str] | None = None,
    path_id: str | None = None,
    step_id: str | None = None,
) -> tuple[str, dict[str, Any]]:
    """
    Multi-turn generation for quality:
      1) plan (goals + figure picks + outline)
      2) write full article
      3) optional refine if embeds/length weak
    Falls back to single-shot when there is no textbook reserve.
    """
    from app import bookgraph

    avoid = {str(x).lower() for x in (avoid_figure_ids or set()) if x}
    meta: dict[str, Any] = {
        "turns": 1,
        "planned_figures": 0,
        "avoid_figure_ids": len(avoid),
    }
    # 0-based index for teaching contracts
    step_idx0 = max(0, int(step_n) - 1)
    contract_block = ""
    orch_assigned: list[dict[str, Any]] = []
    try:
        from app.teaching_contract import (
            assigned_figures_for_step,
            format_contract_for_step,
            peer_primary_figure_ids,
        )

        orch = None
        if path_id:
            ctx_meta = await _load_path_book_context(path_id)
            orch = (ctx_meta or {}).get("teaching_orchestration")
        if isinstance(orch, dict) and orch.get("steps"):
            contract_block = format_contract_for_step(orch, step_index=step_idx0)
            meta["teaching_contract"] = bool(contract_block)
            orch_assigned = assigned_figures_for_step(orch, step_index=step_idx0)
            peer_ids = peer_primary_figure_ids(orch, step_index=step_idx0)
            # Peer primaries stay avoided unless this step was given a callback/primary slot.
            assigned_ids = {
                str(a.get("block_id") or "").lower()
                for a in orch_assigned
                if a.get("block_id")
            }
            avoid |= peer_ids - assigned_ids
            meta["assigned_figures"] = len(orch_assigned)
            if assigned_ids:
                _reserve_path_figures(path_id, assigned_ids, step_id=step_id)
    except Exception as exc:  # noqa: BLE001
        meta["teaching_contract_error"] = str(exc)[:160]
    use_multiturn = bool(reserve_block) and (has_figures or chapter_count >= 2)

    quiz_hint = """Inline formative quiz (optional):
- If this step teaches a testable concept, you MAY append at most ONE complete quiz at the end.
- Exact format (complete JSON + closing fence; never truncate):
:::inline-quiz
{"id":"q1","prompt":"...","type":"single","options":[{"id":"a","text":"..."},{"id":"b","text":"..."},{"id":"c","text":"..."}],"answer":["a"],"explanation":"..."}
:::
- Prefer 0 quizzes for pure narrative / transition / glossary steps.
- If unsure you can finish the JSON, omit the quiz entirely."""

    teacher_system = (
        f"You are an expert teacher of {topic}. Write engaging Markdown tutorial "
        f"content in {lang_name}. No word counts or meta-commentary in the output."
    )
    if not _is_technical_topic(topic):
        # Medicine/law/finance/humanities: a fenced code block is always noise.
        teacher_system += (
            " This subject is not computer science: never emit fenced code blocks, "
            "source code, or programming syntax. Use subject-specific cases, textbook "
            "figures and worked examples instead."
        )
    if reserve_block:
        teacher_system += (
            " Lead with THIS step's goal; weave multi-chapter overviews with selected "
            "figure meanings into one coherent article; stay consistent with entity definitions."
        )
    if contract_block:
        teacher_system += (
            " Obey the cross-step teaching contract: do not reteach points owned by earlier steps; "
            "only cite/handoff them. Keep this step's must_teach as the spine."
        )

    prior_fig_block = _format_prior_used_figures_block(usable_figures, avoid)
    # Shortlist for the planner: the fast model reliably picks from an explicit
    # candidate list but tends to answer "none" when it must mine a 14k-character
    # catalog. Scores come from the same relevance function the post-pass uses.
    shortlist_block = ""
    if use_multiturn and usable_figures and n_max > 0:
        try:
            focus_q = f"{title} {description or ''}".strip()
            candidates = bookgraph.figures_relevant_to_step(
                usable_figures,
                focus_query=focus_q,
                avoid_ids=avoid,
                floor=int(getattr(bookgraph, "FIGURE_RELEVANCE_FLOOR", 45) or 45),
            )[: max(1, min(int(n_max), 6))]
            if candidates:
                lines = ["### 本节高相关候选图（已按语义筛选，可按需取舍）"]
                for i, f in enumerate(candidates, 1):
                    lines.append(
                        f"{i}. {str(f.get('caption') or '')[:50]}\n"
                        f"   id: {f.get('block_id')}\n"
                        f"   object: {str(f.get('object_identity') or '')[:80]}\n"
                        f"   teach: {str(f.get('teaching_point') or '')[:100]}"
                    )
                shortlist_block = "\n".join(lines)
        except Exception as exc:  # noqa: BLE001
            _log.warning("figure shortlist failed: %s", exc)
    plan_block = ""
    if use_multiturn:
        plan_system = (
            f"You are a curriculum designer for {topic}. "
            "Output JSON only. Do not write the full article yet."
        )
        if not _is_technical_topic(topic):
            plan_system += " Never plan code snippets, source files or programming examples."
        plan_user = f"""Step title: "{title}"
{f'Context: {description}' if description else ''}
{f'Previous step: {prev_title}' if prev_title else ''}
This is step {step_n} of {total}. Selected chapters≈{chapter_count}.
{personalization}
{reserve_block}
{reserve_volatile}
{contract_block}
{prior_fig_block}
{shortlist_block}

Task — PLAN ONLY (JSON). Figures first, then prose:
1) Read teaching contract + chapter/section overviews: what must THIS step uniquely achieve?
   Respect do_not_reteach / prior covered points — plan only handoff citations for those.
2) For EACH candidate figure, read object / vision / teach — these fields ARE the image meaning.
3) If a 高相关候选 list is provided above, prefer those (they were pre-matched to this step).
   Select up to {n_max} figures whose teach/object meaning matches THIS step.
   - Gate by meaning, not by page order or "need more pictures".
   - Prefer figures listed under 本步分配插图 in the teaching contract (must include them).
   - Examples: 错觉/亮度恒常性 → illusion/constancy figure; 传感/ISP/噪声 → sensing-pipeline;
     立体视觉/深度 → stereo/depth; 光流/运动 → flow/motion. Reject cross-topic mismatches.
   - A strongly matching candidate SHOULD be selected; only skip when the meaning really clashes.
     Returning none is allowed, but it means "nothing above genuinely fits", not "be cautious".
   - FORBIDDEN: padding with off-topic figures; FORBIDDEN: reusing the same early cluster every step.
4) Prefer figures NOT marked 「他步已用」 / 他步独占. If contract marks callback, set
   "reuse": true and put 回引/承接 in why — then plan ONLY a new teaching angle
   (e.g. layer dependency), never a fresh introduction of the same diagram.
5) Outline the sections: NEW figures get explanation (several sentences) before embed;
   REUSE figures get one-sentence handoff + new angle only.
   Article length targets thousands of 字 — do not plan a short outline.

Return JSON:
{{
  "chapter_goals": ["..."],
  "synthesis_angle": "...",
  "outline": ["## ...", "## ..."],
  "selected_figures": [
    {{
      "block_id":"<uuid from catalog>",
      "caption":"...",
      "understood_object":"<copy object field>",
      "understood_teach":"<copy teach field in your own words>",
      "why":"<how this figure's meaning serves THIS step>",
      "where_in_article":"<section where you first explain then embed>",
      "reuse": false
    }}
  ]
}}
Use only block_id values that appear in the catalog. Prefer figures with teach/object that match the step title."""
        try:
            plan = await llm.chat_json(
                [
                    {"role": "system", "content": plan_system},
                    {"role": "user", "content": plan_user},
                ],
                temperature=0.35,
                max_tokens=4000,
                # Fast model: this is picking catalog block_ids + an outline, not
                # prose. Measured 40.1s on the reasoning model vs 2.5s here with
                # identical picks, and it runs once per step.
                model=None,
            )
            if not isinstance(plan, dict):
                plan = {}
            # Seed / override with orchestration figure allocation from draft→integrate.
            if orch_assigned:
                picks = list(plan.get("selected_figures") or [])
                if not isinstance(picks, list):
                    picks = []
                have = {
                    str(p.get("block_id") or "").lower()
                    for p in picks
                    if isinstance(p, dict)
                }
                seeded: list[dict[str, Any]] = []
                for a in orch_assigned:
                    bid = str(a.get("block_id") or "").strip()
                    if not bid:
                        continue
                    mode = str(a.get("mode") or "primary")
                    seeded.append(
                        {
                            "block_id": bid,
                            "caption": a.get("caption") or "",
                            "understood_object": a.get("object") or "",
                            "understood_teach": a.get("teaching") or "",
                            "why": a.get("why")
                            or (
                                "回引承接前文同图"
                                if mode == "callback"
                                else "教学契约主讲分配"
                            ),
                            "where_in_article": (
                                "承接前文后补新角度"
                                if mode == "callback"
                                else "主讲段解释后嵌入"
                            ),
                            "reuse": mode == "callback",
                        }
                    )
                    have.add(bid.lower())
                # Keep model extras only if not colliding with allocation + avoid.
                for p in picks:
                    if not isinstance(p, dict):
                        continue
                    bid = str(p.get("block_id") or "").lower()
                    if not bid or bid in have or bid in avoid:
                        continue
                    seeded.append(p)
                    have.add(bid)
                plan["selected_figures"] = seeded
            plan_block, planned_n = _format_selected_figure_plan(
                plan,
                usable_figures,
                n_min=n_min,
                n_max=n_max,
                avoid_ids=avoid,
                focus_query=f"{title} {description or ''}".strip(),
            )
            # Reserve planned ids so parallel sibling steps prefer other figures.
            planned_ids = {
                str(x.get("block_id") or "").lower()
                for x in ((plan or {}).get("selected_figures") or [])
                if isinstance(x, dict) and x.get("block_id")
            }
            # Also reserve whatever survived validation (from plan_block embeds).
            planned_ids |= _figure_ids_in_markdown(plan_block)
            _reserve_path_figures(path_id, planned_ids, step_id=step_id)
            meta["turns"] = 2
            meta["planned_figures"] = planned_n
            meta["plan"] = {
                "goals": (plan or {}).get("chapter_goals") if isinstance(plan, dict) else None,
                "selected": planned_n,
            }
        except Exception as exc:  # noqa: BLE001
            meta["plan_error"] = str(exc)[:200]
            plan_block = ""
            use_multiturn = False

    figure_write_rule = ""
    if has_figures and n_max > 0:
        figure_write_rule = (
            f"Figure catalog size={len(usable_figures)}; chapters≈{chapter_count}; "
            f"already-used-elsewhere≈{len(avoid)}. "
            f"Embed up to {n_max} figures UNDERSTOOD from catalog teach/object (no quota — zero is fine). "
            "For EACH NEW figure: (1) write several sentences of context first, (2) cite「如图/下图…」, "
            "(3) paste exact catalog/plan embed once immediately after that prose — "
            "NEVER place an image right under a bare markdown heading with no explanation. "
            "For REUSE/CALLBACK figures: (1) one sentence 承接前文, (2) paste the embed "
            "again so the figure is visible, (3) only the new angle — never re-explain "
            "basics, never mention the figure without showing it. "
            "If you write 下图展示了X, X must match the figure meaning and the image must follow. "
            "Do NOT embed off-topic figures (e.g. ISP pipeline in an illusion lesson). "
            "If a catalog item has suitable: tags, embed it ONLY when this step's goal "
            "matches those contexts; otherwise skip. "
            "Do NOT paste embeds as decoration without prior explanation. "
            "Fewer well-matched figures beat padding. "
            "FORBIDDEN: inventing URLs, mismatched padding, cloning prior steps' figure set "
            "or re-introducing the same textbook figure without handoff."
        )

    write_system = teacher_system + (" " + figure_write_rule if figure_write_rule else "")
    if word_max >= 3800:
        structure_hint = "Structure: 6-9 `##` sections; use `###` subsections when a section has several sub-ideas."
    elif word_max >= 2600:
        structure_hint = "Structure: 4-7 `##` sections; use `###` when a section has several sub-ideas."
    elif word_max >= 1800:
        structure_hint = "Structure: 3-5 `##` sections; keep one idea per section."
    else:
        structure_hint = "Structure: 2-4 focused `##` sections; this is a compact piece, no padding."
    write_user = f"""Teach about "{title}".
{f'Context: {description}' if description else ''}
{f'Previous step: {prev_title}' if prev_title else ''}
This is step {step_n} of {total}.
{personalization}
Honor the Personalization Context above: length, tone, complexity, example style and learning approach are the learner's saved preferences — follow them instead of your own default.
{reserve_block}
{reserve_volatile}
{contract_block}
{prior_fig_block}
{plan_block}
Primary directive: follow this learning-plan step's goal AND the teaching contract.
{"If a point is listed under 禁止重讲 / 前序已主讲, mention it only as a brief citation and move on — do not reopen a full explanation with new examples." if contract_block else ""}
{"If a figure is listed under 前序步骤已嵌入的图, do not teach it as a first introduction." if prior_fig_block else ""}
{"Follow the AUTHORING PLAN: NEW figures → explain teach/object then embed; REUSE/CALLBACK → 承接句 + paste embed again + new angle only (never text-only reference)." if plan_block else "Understand chapter overviews and each figure's teach/object first; write context from that understanding; then embed matching figures."}
Write {word_min}-{word_max} Chinese characters (字). This is the target for the chosen length preference — meet it rather than writing a short outline.
{structure_hint}
{"Only catalog embeds; each image at most once; every embed must be preceded by an explanation grounded in that figure's teach/object." if has_figures else ""}
Do NOT include word counts. Output ONLY educational content.

{quiz_hint}"""

    messages: list[dict[str, str]] = [
        {"role": "system", "content": write_system},
        {"role": "user", "content": write_user},
    ]
    try:
        text = await llm.chat(messages, max_tokens=max_tokens, temperature=0.65)
    except llm.AIOutputTruncated as exc:
        # Budget exhausted mid-article: continue from the break instead of
        # paying for a full restart (and instead of shipping a stub).
        meta["truncated"] = True
        text = exc.partial
        if text:
            try:
                tail = await llm.chat(
                    [
                        {"role": "system", "content": write_system},
                        {"role": "user", "content": write_user},
                        {"role": "assistant", "content": text},
                        {
                            "role": "user",
                            "content": (
                                "Your previous answer hit the length limit. Continue the "
                                "article from the exact break point — do not repeat any "
                                "earlier text, do not re-open a heading you already wrote. "
                                "Finish the remaining sections and the optional quiz."
                            ),
                        },
                    ],
                    max_tokens=max_tokens,
                    temperature=0.6,
                )
                text = text + tail
                meta["continued"] = True
            except llm.AIOutputTruncated as exc2:
                text = text + exc2.partial
                meta["continued"] = True
        if not text:
            raise
    cleaned = llm.clean_meta(text)
    focus_q = f"{title} {description or ''}".strip()
    if book_id:
        cleaned = bookgraph.polish_article_figures(
            cleaned,
            figures,
            book_id=book_id,
            focus_query=focus_q,
            avoid_figure_ids=avoid,
            required=orch_assigned,
        )

    min_han = int(word_min * 0.85)
    embed_n = _count_md_embeds(cleaned)
    han_n = _han_count(cleaned)
    need_refine = use_multiturn and han_n < min_han
    if need_refine:
        meta["turns"] = int(meta.get("turns") or 2) + 1
        refine_user = f"""Revise the draft below to improve quality. Keep Markdown.

Requirements:
- Reach {word_min}-{word_max} Chinese characters (字); stay inside the learner's chosen length band.
- Keep the learner's tone / complexity / example style / learning approach from the Personalization Context; do not flatten it into a generic textbook voice.
- Follow the step goal, teaching contract, and chapter synthesis.
{"- Strip or shrink any reteaching of 禁止重讲 / 前序已主讲 points; keep only short citations." if contract_block else ""}
{"- Keep ONLY figures whose teach/object meaning matches this step. Before each NEW embed, write several paragraphs explaining what the image shows and why it belongs here; drop every off-topic embed." if has_figures else ""}
{"- Callback/reuse figures: one-sentence 承接前文, then re-embed the same image, then new angle only. Do not mention a prior figure without showing it again." if prior_fig_block else ""}
- Do not invent image URLs. Prefer fewer meaning-matched figures over padding.
- Output ONLY the improved educational article (quiz optional as before).

TEACHING CONTRACT reminder:
{contract_block or "(none)"}

PRIOR FIGURES reminder:
{prior_fig_block or "(none)"}

AUTHORING PLAN reminder:
{plan_block or "(none)"}

DRAFT:
{cleaned[:12000]}"""
        try:
            refined = await llm.chat(
                [
                    {"role": "system", "content": write_system},
                    {"role": "user", "content": refine_user},
                ],
                max_tokens=max_tokens,
                temperature=0.55,
            )
            refined_clean = llm.clean_meta(refined)
            if book_id:
                refined_clean = bookgraph.polish_article_figures(
                    refined_clean,
                    figures,
                    book_id=book_id,
                    focus_query=focus_q,
                    avoid_figure_ids=avoid,
                    required=orch_assigned,
                )
            # Keep refine only if it improves the draft. The refine pass tends to
            # compress prose, so a shorter result loses unless it also fixes the
            # length band; a result still under the band is never accepted.
            refined_han = _han_count(refined_clean)
            refined_embed_n = _count_md_embeds(refined_clean)
            non_shrinking = refined_han >= han_n
            figure_gain = (
                has_figures
                and refined_embed_n > embed_n
                and refined_han >= int(han_n * 0.9)
            )
            if (non_shrinking or figure_gain) and refined_han >= int(min_han * 0.9):
                cleaned = refined_clean
                meta["refined"] = True
            else:
                meta["refined"] = False
        except Exception as exc:  # noqa: BLE001
            meta["refine_error"] = str(exc)[:200]

    meta["embed_count"] = _count_md_embeds(cleaned)
    meta["chars"] = len(cleaned)
    meta["han"] = _han_count(cleaned)
    meta["han_target"] = {"min": word_min, "max": word_max}
    return cleaned, meta


async def _gen_step(body: dict[str, Any], user: UserCtx) -> Response:
    step_id = body.get("stepId")
    topic = body.get("topic") or ""
    title = body.get("title") or ""
    if not step_id or not topic or not title:
        return _err("Missing required parameters", 400)

    regenerate = bool(body.get("regenerate"))
    with learn_db() as conn:
        row = conn.execute(
            "SELECT id, path_id, order_index, content, detailed_content "
            "FROM learning_steps WHERE id = %s",
            (step_id,),
        ).fetchone()
        if not row:
            return _err("Step not found", 404)
        if row.get("detailed_content") and not regenerate:
            return _json({"content": row["detailed_content"]})
        prev_title = None
        if (row.get("order_index") or 0) > 0:
            prev = conn.execute(
                "SELECT title FROM learning_steps "
                "WHERE path_id = %s AND order_index = %s",
                (row["path_id"], row["order_index"] - 1),
            ).fetchone()
            prev_title = prev["title"] if prev else None
        description = row.get("content") or ""

    lang, lang_name = llm.lang_pair(body)
    step_n = body.get("stepNumber") or ((row.get("order_index") or 0) + 1)
    total = body.get("totalSteps") or 10
    prefs = _resolve_step_preferences(body, path_id=str(row.get("path_id") or ""), user_id=user.id)
    personalization = _personalization_prompt(prefs, topic=topic)
    from app import bookgraph

    path_id_s = str(row.get("path_id") or "")
    # If plan-time orchestration never landed, build figure allocation before writing.
    try:
        await _ensure_teaching_orchestration(
            path_id_s,
            topic=str(topic),
            lang_name=str(lang_name),
        )
    except Exception as exc:  # noqa: BLE001
        _log.warning("ensure teaching orch skipped path=%s: %s", path_id_s, exc)

    avoid_ids = _path_used_figure_ids(path_id_s, exclude_step_id=str(step_id))
    reserve_block, reserve_volatile, figures, book_id = await _book_reserve_for_step(
        path_id=path_id_s,
        title=str(title),
        description=str(description or ""),
        body=body,
        avoid_figure_ids=avoid_ids,
    )
    usable_figures = [
        f for f in figures if isinstance(f, dict) and f.get("usable") != "0"
    ] or figures
    # Prefer unused figures first so planning/fill does not keep grabbing 图1-1.
    if avoid_ids:
        usable_figures = sorted(
            usable_figures,
            key=lambda f: (
                1 if str(f.get("block_id") or "").lower() in avoid_ids else 0,
                str(f.get("page") or "9999"),
            ),
        )
    has_figures = bool(usable_figures) or ("图片目录" in (reserve_block or ""))
    # Prefer chapter_ids already on the request; fall back to path metadata once.
    chapter_ids_body = body.get("chapter_ids") or []
    chapter_count = max(1, len(chapter_ids_body) if isinstance(chapter_ids_body, list) else 1)
    if chapter_count <= 1:
        try:
            ctx_meta = await _load_path_book_context(path_id_s)
            chapter_count = max(
                1, len((ctx_meta or {}).get("selected_chapter_ids") or []) or 1
            )
        except Exception:
            chapter_count = 1
    # Length after we know figures/chapters — never starve figure-grounded tutorials.
    word_min, word_max, max_tokens = _word_count_target(
        prefs, has_figures=has_figures, chapter_count=chapter_count
    )
    if has_figures:
        personalization = (
            (personalization + "\n" if personalization else "")
            + f"**Length for this step:** {word_min}-{word_max} 字 (already scaled for the "
            "figures and chapters). For each selected figure, spend several sentences "
            "explaining what the image shows (object/teach) before embedding it."
        )
    # Figure density follows the catalog (old behaviour). The relevance probe is
    # deliberately NOT a hard cap: once other steps have claimed most figures the
    # remaining pool scores low, and capping n_min there collapses the article to
    # a figureless stub. Relevance only informs ordering/fill below.
    step_figures = bookgraph.figures_relevant_to_step(
        usable_figures,
        focus_query=f"{title} {description or ''}".strip(),
        avoid_ids=avoid_ids,
    )
    relevant_n = len(step_figures)
    # Figures are never a quota: a step embeds only what its prose can genuinely
    # explain. n_min is intentionally 0 so a short article or a weak figure pool
    # never triggers force-fill or a refine retry; n_max stays as plan guidance.
    n_min = 0
    n_max = (
        bookgraph.figure_embed_quota(
            len(usable_figures),
            content_length=str(prefs.get("content_length") or ""),
            learning_approach=str(prefs.get("learning_approach") or ""),
            chapter_count=chapter_count,
        )[1]
        if has_figures
        else 0
    )
    # Never aim for more distinct visuals than the step can actually tell apart.
    distinct_n = _distinct_figure_clusters(usable_figures)
    if distinct_n:
        n_max = min(n_max, distinct_n)
    # Homogeneous K-line catalogs: fewer embeds/step so steps don't clone the same layout.
    if has_figures and bookgraph.catalog_looks_homogeneous(usable_figures):
        n_max = min(n_max, 3)
    # Leave room for later steps when many figures already reserved.
    unused_n = sum(
        1
        for f in usable_figures
        if str(f.get("block_id") or "").lower() not in avoid_ids
    )
    if unused_n > 0:
        n_max = min(n_max, max(1, unused_n))

    cleaned, turn_meta = await _gen_step_article_turns(
        topic=str(topic),
        title=str(title),
        description=str(description or ""),
        prev_title=str(prev_title) if prev_title else None,
        step_n=int(step_n),
        total=int(total),
        lang_name=str(lang_name),
        personalization=personalization,
        reserve_block=reserve_block,
        reserve_volatile=reserve_volatile,
        figures=figures,
        usable_figures=usable_figures,
        book_id=book_id,
        has_figures=has_figures,
        chapter_count=chapter_count,
        n_min=n_min,
        n_max=n_max,
        word_min=word_min,
        word_max=word_max,
        max_tokens=max_tokens,
        avoid_figure_ids=avoid_ids,
        path_id=path_id_s,
        step_id=str(step_id),
    )
    _reserve_path_figures(
        path_id_s, _figure_ids_in_markdown(cleaned), step_id=step_id
    )

    min_han = int(word_min * 0.85)

    if _han_count(cleaned) < min_han:
        return _err(
            "Generated content is too short or incomplete",
            extra_han=_han_count(cleaned),
            target=min_han,
        )

    with learn_db() as conn:
        conn.execute(
            "UPDATE learning_steps SET detailed_content = %s WHERE id = %s",
            (cleaned, step_id),
        )
    return _json(
        {
            "content": cleaned,
            "applied_preferences": prefs,
            "word_target": {"min": word_min, "max": word_max},
            "figures_available": len(usable_figures),
            "figures_relevant": relevant_n,
            "figure_embed_target": {"min": n_min, "max": n_max},
            "generation": turn_meta,
        }
    )


async def _visual_explainer(body: dict[str, Any], mode: str) -> Response:
    topic = body.get("topic") or body.get("title") or "topic"
    title = body.get("title") or topic
    description = body.get("description") or ""
    lang, lang_name = llm.lang_pair(body)

    if mode == "propose":
        parsed = await llm.chat_json(
            [
                {
                    "role": "system",
                    "content": f"Propose visual explainers in {lang_name}. JSON only.",
                },
                {
                    "role": "user",
                    "content": f"""Topic: {topic}
Title: {title}
Description: {description[:800]}

Propose 2 visual explainer options.
JSON:
{{"proposals":[
  {{"id":"p1","title":"...","format":"walkthrough","summary":"...","sources":[]}},
  {{"id":"p2","title":"...","format":"explorer","summary":"...","sources":[]}}
]}}""",
                },
            ],
            max_tokens=1000,
        )
        proposals = parsed.get("proposals") or []
        for i, p in enumerate(proposals):
            p.setdefault("id", f"p{i+1}")
            p.setdefault("format", "walkthrough")
            p.setdefault("sources", [])
        return _json({"proposals": proposals[:3]})

    # build
    proposal = body.get("proposal") or {}
    fmt = proposal.get("format") or "walkthrough"
    parsed = await llm.chat_json(
        [
            {
                "role": "system",
                "content": (
                    f"Build a visual explainer script in {lang_name}. JSON only. "
                    "Use ops: add/hl/fly/banner."
                ),
            },
            {
                "role": "user",
                "content": f"""Build a {fmt} visual for "{proposal.get('title') or title}" about {topic}.
Summary: {proposal.get('summary') or description[:400]}

Return JSON:
{{"format":"{fmt}","title":"...","steps":[
  {{"id":"s1","caption":"...","durationMs":4500,"ops":[
    {{"op":"add","id":"a","label":"A","slot":"client","color":"sky"}},
    {{"op":"add","id":"b","label":"B","slot":"server","color":"emerald"}},
    {{"op":"fly","id":"f1","from":"a","to":"b","label":"msg"}}
  ]}}
],"explorer":null}}
Need ≥4 steps and ≥1 fly.""",
            },
        ],
        max_tokens=2500,
        temperature=0.5,
    )
    return _json(parsed)


# ── pure LLM generation ──────────────────────────────────────────────


async def _ai_insight(body: dict[str, Any], user: UserCtx) -> Response:
    question = body.get("question")
    if not question:
        return _err("Question is required", 400)
    from app import bookgraph

    lang, lang_name = llm.lang_pair(body)
    topic = body.get("topic") or ""
    passage = (body.get("selectedText") or "")[:6000]
    taught = (body.get("stepSummary") or "")[:1800]
    step_title = str(body.get("stepTitle") or "").strip()
    path_id = body.get("pathId") or body.get("path_id")
    if not path_id and isinstance(body.get("context"), dict):
        path_id = body["context"].get("pathId") or body["context"].get("path_id")
    path_id = str(path_id or "").strip() or None

    follow_up = str(
        body.get("followUp")
        or body.get("follow_up")
        or body.get("imageQuery")
        or body.get("latestQuestion")
        or ""
    ).strip()
    if not follow_up:
        # Packed history from frontend: "...学员: xxx\n\n请继续回答。"
        q_text = str(question or "")
        if "请继续回答" in q_text or "学员:" in q_text:
            turns = re.findall(
                r"学员:\s*(.+?)(?=\n\n导师:|\n\n学员:|\n\n请继续|$)",
                q_text,
                flags=re.S,
            )
            if turns:
                follow_up = turns[-1].strip()

    is_followup = bool(
        follow_up
        and (
            "请继续回答" in str(question)
            or body.get("followUp")
            or body.get("follow_up")
            or body.get("imageQuery")
            or body.get("latestQuestion")
        )
    )
    # 搜图只用「提问 / 追问」词；首次划词提问用选中原文
    if is_followup:
        search_q = follow_up[:500]
    else:
        search_q = (passage or follow_up or str(question)).strip()[:500]
    if not search_q:
        search_q = str(question).strip()[:500]

    # 正常带上教程语境（给模型整合用）；搜图拆句不加宿主主题，避免冲淡提问词
    book_chapter_titles: list[str] = []
    try:
        book_ctx = await _load_path_book_context(path_id)
        if book_ctx:
            for t in book_ctx.get("selected_chapter_titles") or []:
                if t:
                    book_chapter_titles.append(str(t)[:60])
    except Exception:
        book_ctx = None

    # 图候选相关性：提问词为主，语境为辅（不替代提问词）
    context_blob = "\n".join(
        x
        for x in [
            search_q[:400],
            step_title,
            str(topic)[:120],
            taught[:300],
            passage[:500],
        ]
        if x
    )

    fig_prompt = ""
    fig_rows: list[dict[str, str]] = []
    image_meta: dict[str, Any] = {
        "total": 0,
        "queries_used": [],
        "modes": [],
        "scope": "all_books",
        "search_q": search_q[:120],
        "follow_up": bool(is_followup),
    }
    try:
        # query=提问词；context 仅从提问词里抽的轻量提示，不把「编译教程」整段塞进搜图
        img_res = await bookgraph.search_images_by_meaning(
            search_q,
            book_ids=None,  # 全库
            context=[search_q[:160]],
            limit=8,
            split_query=True,
        )
        items = list(img_res.get("items") or [])
        fig_prompt, fig_rows = bookgraph.format_selection_figures_for_prompt(
            items,
            query=search_q,
            context=context_blob,
            max_n=2,
            for_followup=bool(is_followup),
        )
        image_meta = {
            "total": int(img_res.get("total") or len(items)),
            "kept": len(fig_rows),
            "queries_used": list(img_res.get("queries_used") or []),
            "modes": list(img_res.get("modes") or []),
            "scope": "all_books",
            "search_q": search_q[:120],
            "follow_up": bool(is_followup),
        }
    except Exception:
        fig_prompt, fig_rows = "", []

    chapters_line = "、".join(book_chapter_titles[:6]) if book_chapter_titles else ""
    prompt = f"""You are a Little Tutor. Integrate the tutorial context and optional figures into one coherent answer.

Tutorial topic: {topic or '(none)'}
Chapter: {step_title or '(none)'}
{f'Related chapters: {chapters_line}' if chapters_line else ''}
Taught summary:
\"\"\"{taught or '(none)'}\"\"\"
Selected passage:
\"\"\"{passage or '(none)'}\"\"\"
{'Latest student ask (answer THIS): """' + follow_up + '"""' if is_followup and follow_up else 'Student ask: explain the selected passage.'}
Full message thread for continuity:
\"\"\"{str(question)[:5000]}\"\"\"
{fig_prompt if fig_prompt else 'No textbook figure candidates.'}

Rules:
- entire answer in {lang_name}; markdown OK; clear and concise
- weave tutorial context naturally (do not ignore the course setting)
- if follow-up diverges from the chapter, still answer the ask; briefly relate back when helpful
- figures: at most ONE; only if it helps THIS ask; use exact ![title](url) from embed list; never invent URLs
- prefer no figure over a weak match (宁缺勿滥); let the explanation stand on its own when no good figure"""
    try:
        insight = await llm.chat_or_partial(
            [{"role": "user", "content": prompt}], max_tokens=1400
        )
    except HTTPException:
        insight = (
            "抱歉，暂时无法生成解答，请稍后重试。"
            if lang == "zh"
            else "Sorry, I couldn't generate an insight. Please try again."
        )
        return _json({"insight": insight, "error": "upstream"}, status=500)

    # 清掉编造 URL；追问若模型漏贴高相关图则补一张，其余交给模型整合
    insight = bookgraph.sanitize_selection_figure_embeds(
        insight,
        fig_rows,
        max_n=1,
        soft_append=bool(is_followup),
        min_overlap=0.28,
    )
    return _json(
        {
            "insight": insight,
            "figures": fig_rows,
            "image_search": image_meta,
        }
    )


async def _modes_transform(body: dict[str, Any], user: UserCtx) -> Response:
    mode = body.get("mode")
    content = body.get("content")
    if not mode or not content:
        return _err("mode and content are required", 400)
    lang, lang_name = llm.lang_pair(body)
    topic = body.get("topic") or "General"
    title = body.get("title") or "Section"
    selection = body.get("selection") or ""
    base = (
        f"Topic: {topic}\nTitle: {title}\n\nLearning content:\n\"\"\"\n{content[:6000]}\n\"\"\"\n"
    )
    if selection:
        base += f'\nFocus excerpt:\n"""\n{selection[:2000]}\n"""\n'
    mode_hints = {
        "mental_models": "Extract 2-3 key mental models. Max 200 words.",
        "socratic": "Create 4-5 thought-provoking questions. Max 150 words.",
        "worked_examples": "Create 1-2 practical examples. Max 200 words.",
        "visual_summary": "Create a brief visual summary structure. Max 200 words.",
        "active_practice": "Create 1-2 practical exercises. Max 200 words.",
        "story_mode": "Tell a brief story illustrating the concepts. Max 200 words.",
    }
    hint = mode_hints.get(str(mode), "Transform into a helpful learning format.")
    text = await llm.chat_or_partial(
        [
            {
                "role": "system",
                "content": f"Expert educator. Write in {lang_name}. {hint}",
            },
            {"role": "user", "content": base + "\n" + hint},
        ],
        max_tokens=800,
        temperature=0.6,
    )
    return _json({"content": text, "mode": mode})


async def _deep_dive_content(body: dict[str, Any], user: UserCtx) -> Response:
    topic = body.get("topic")
    title = body.get("title")
    if not topic or not title:
        return _err("Topic and title are required", 400)
    lang, lang_name = llm.lang_pair(body)
    original = (body.get("originalContent") or "")[:3000]
    prompt = f"""Write a SHORT 2-3 paragraph overview about "{title}" related to "{topic}".
{f'Context: {original}' if original else ''}
Entirely in {lang_name}. Concise Markdown. No lengthy essays."""
    try:
        content = await llm.chat_or_partial([{"role": "user", "content": prompt}], max_tokens=500)
    except HTTPException as exc:
        return _json(
            {
                "error": str(exc.detail),
                "content": f"# Error\n\nCould not generate deep dive content.",
            },
            status=500,
        )
    return _json({"content": content})


async def _related_topics_edge(body: dict[str, Any], user: UserCtx) -> Response:
    """generate-related-topics / generate-deep-dive-topics."""
    title = (body.get("title") or body.get("topic") or "").strip()
    content = (body.get("content") or body.get("description") or "")[:6000]
    if not title and not content:
        return _err("title or content required", 400)
    lang, lang_name = llm.lang_pair(body)
    n = 10 if body.get("description") is not None or "project" in str(body) else 4
    # deep-dive-topics style uses content+topic; related-topics uses title+description
    topic = body.get("topic") or title
    prompt = f"""Based on "{title or topic}"{f' / content: {content[:2000]}' if content else ''},
suggest exactly {n} related topics in {lang_name}.
JSON: {{"topics":[{{"id":"...","title":"...","description":"...","similarity":0.9,"difficulty":"intermediate","relevance":0.9}}]}}"""
    try:
        parsed = await llm.chat_json([{"role": "user", "content": prompt}], max_tokens=1500)
        topics = []
        for t in (parsed.get("topics") or [])[:n]:
            topics.append(
                {
                    "id": t.get("id") or str(uuid.uuid4()),
                    "title": t.get("title") or title,
                    "description": t.get("description") or "",
                    "similarity": float(t.get("similarity") or t.get("relevance") or 0.8),
                    "difficulty": t.get("difficulty") or "intermediate",
                    "relevance": float(t.get("relevance") or t.get("similarity") or 0.8),
                }
            )
        if topics:
            return _json({"topics": topics})
    except HTTPException:
        pass
    return _json(
        {
            "topics": [
                {
                    "id": str(uuid.uuid4()),
                    "title": f"深入理解{topic}" if lang == "zh" else f"Advanced {topic}",
                    "description": "",
                    "similarity": 0.85,
                    "difficulty": "intermediate",
                    "relevance": 0.85,
                }
            ]
        }
    )


async def _chat_tutor(body: dict[str, Any], user: UserCtx) -> Response:
    lang, lang_name = llm.lang_pair(body)
    ctx = body.get("context") or {}
    if body.get("generatePrompts"):
        topic = ctx.get("topic") or ( "这个主题" if lang == "zh" else "this topic")
        snippet = (ctx.get("content") or "")[:500]
        try:
            raw = await llm.chat_or_partial(
                [
                    {
                        "role": "system",
                        "content": (
                            f"Generate exactly 4 conversation starters in {lang_name} "
                            f'for topic "{topic}". Content: "{snippet}". '
                            "Respond with ONLY a JSON array of 4 strings."
                        ),
                    },
                    {"role": "user", "content": "Generate now."},
                ],
                max_tokens=400,
            )
            m = re.search(r"\[[\s\S]*\]", raw)
            prompts = json.loads(m.group(0) if m else raw)
            if isinstance(prompts, list) and len(prompts) >= 4:
                return _json({"suggestedPrompts": [str(p) for p in prompts[:4]]})
        except Exception:
            pass
        fb = (
            [
                f"{topic} 的关键概念是什么？",
                "能举一个实际例子说明如何应用吗？",
                "这和我们目前学到的内容有什么联系？",
                "这里最需要记住的一点是什么？",
            ]
            if lang == "zh"
            else [
                f"What are the key concepts in {topic}?",
                "Can you give a practical example?",
                "How does this connect to what we've learned?",
                "What's the most important takeaway?",
            ]
        )
        return _json({"suggestedPrompts": fb})

    message = body.get("message")
    if not message:
        return _err("Message is required", 400)
    system = f"""You are a friendly AI tutor for "{ctx.get('topic') or 'various topics'}".
Keep responses SHORT (2-4 sentences). Conversational. One follow-up question. In {lang_name}.
{f"Content:\\n{str(ctx.get('content') or '')[:3000]}" if ctx.get('content') else ''}"""
    messages = [{"role": "system", "content": system}]
    for h in body.get("conversationHistory") or []:
        if isinstance(h, dict) and h.get("role") and h.get("content"):
            messages.append({"role": h["role"], "content": str(h["content"])})
    messages.append({"role": "user", "content": str(message)})
    try:
        text = await llm.chat_or_partial(messages, max_tokens=800, temperature=0.8)
    except HTTPException:
        text = (
            "抱歉，我现在有点忙，请稍后再试。"
            if lang == "zh"
            else "I'm having trouble responding right now. Please try again."
        )
        return _json({"response": text, "error": "upstream"}, status=500)
    return _json({"response": text})


async def _learning_journey(body: dict[str, Any], user: UserCtx) -> Response:
    action = body.get("action")
    lang, lang_name = llm.lang_pair(body)
    rule = f"Write ALL human-readable text in {lang_name}. Keep JSON keys in English."

    if action == "generate-topics":
        interest = body.get("interest") or {}
        label = interest.get("title") or interest.get("freeText") or interest.get("category") or "learning"
        parsed = await llm.chat_json(
            [
                {
                    "role": "system",
                    "content": f"Learning advisor. {rule} JSON only.",
                },
                {
                    "role": "user",
                    "content": f"""Category: {label}
Desc: {interest.get('description') or ''}
Free text: {interest.get('freeText') or ''}
Generate 24-36 concrete topic names ONLY in this category.
JSON: {{"topics":["..."]}}""",
                },
            ],
            max_tokens=2000,
        )
        return _json(parsed)

    if action == "generate-skills":
        topic = body.get("topic") or {}
        parsed = await llm.chat_json(
            [
                {
                    "role": "system",
                    "content": f"Learning advisor. {rule} JSON only.",
                },
                {
                    "role": "user",
                    "content": f"""For topic "{topic.get('title')}", generate 30-40 subtopics.
JSON: {{"skills":["..."]}}""",
                },
            ],
            max_tokens=2000,
        )
        return _json(parsed)

    if action == "generate-plan":
        topic = body.get("topic") or {}
        skills = body.get("skills") or []
        skills_list = ", ".join(
            f"{s.get('name')} ({s.get('level')})" for s in skills if isinstance(s, dict)
        )
        parsed = await llm.chat_json(
            [
                {
                    "role": "system",
                    "content": f"Learning advisor. {rule} JSON only.",
                },
                {
                    "role": "user",
                    "content": f"""Plan for "{topic.get('title')}" with skills: {skills_list}
JSON: {{"title":"...","description":"...","totalDuration":"...","weeklyCommitment":"...","milestones":[{{"week":1,"title":"...","description":"...","tasks":["..."]}}],"firstProject":{{"title":"...","description":"..."}}}}""",
                },
            ],
            max_tokens=2500,
        )
        return _json(parsed)

    return _err(f"Unknown action: {action}", 400)


async def _daily_community(body: dict[str, Any], user: UserCtx) -> Response:
    lang, lang_name = llm.lang_pair(body)
    count = int(body.get("count") or 5)
    parsed = await llm.chat_json(
        [
            {
                "role": "system",
                "content": f"Community topic curator. Write in {lang_name}. JSON only.",
            },
            {
                "role": "user",
                "content": f"""Generate {count} engaging daily community learning topics.
JSON: {{"topics":[{{"title":"...","description":"...","category":"..."}}]}}""",
            },
        ],
        max_tokens=1500,
    )
    return _json(parsed)


async def _recommend_topics(body: dict[str, Any], user: UserCtx) -> Response:
    _ = user
    lang, lang_name = llm.lang_pair(body)
    try:
        parsed = await llm.chat_json(
            [
                {
                    "role": "system",
                    "content": f"Recommend learning topics in {lang_name}. JSON only.",
                },
                {
                    "role": "user",
                    "content": (
                        "Suggest 6 personalized topics. "
                        'JSON: {"topics":[{"topic":"...","reason":"...","difficulty":"intermediate"}]}'
                    ),
                },
            ],
            max_tokens=1000,
        )
    except HTTPException:
        parsed = {}
    topics = []
    for t in parsed.get("topics") or []:
        name = (t.get("topic") or t.get("title") or "").strip()
        if not name:
            continue
        topics.append(
            {
                "topic": name,
                "reason": t.get("reason") or "",
                "difficulty": t.get("difficulty") or "intermediate",
            }
        )
    return _json({"topics": topics})


async def _predictive(body: dict[str, Any], user: UserCtx) -> Response:
    """Must match FE PredictiveRecommendation: topic/reason/priority/confidence/signals."""
    _ = user
    lang, lang_name = llm.lang_pair(body)
    try:
        parsed = await llm.chat_json(
            [
                {
                    "role": "system",
                    "content": f"Predictive learning coach in {lang_name}. JSON only.",
                },
                {
                    "role": "user",
                    "content": (
                        "Suggest exactly 8 NEW learning topics. "
                        'JSON: {"recommendations":[{"topic":"...","reason":"...",'
                        '"priority":"high","confidence":0.8,"signals":["goal"]}]}'
                    ),
                },
            ],
            max_tokens=1500,
        )
    except HTTPException:
        parsed = {}
    out = []
    for r in parsed.get("recommendations") or []:
        topic = (r.get("topic") or r.get("title") or "").strip()
        if not topic:
            continue
        pri = r.get("priority") if r.get("priority") in ("high", "medium", "low") else "medium"
        conf = r.get("confidence")
        try:
            conf_f = float(conf) if conf is not None else 0.7
        except (TypeError, ValueError):
            conf_f = 0.7
        signals = r.get("signals") if isinstance(r.get("signals"), list) else ["ai"]
        out.append(
            {
                "topic": topic,
                "reason": str(r.get("reason") or "").strip() or topic,
                "priority": pri,
                "confidence": conf_f,
                "signals": [str(s) for s in signals],
            }
        )
    return _json({"recommendations": out})


# ── assessment ────────────────────────────────────────────────────────


async def _trigger_assessment(body: dict[str, Any], user: UserCtx) -> Response:
    path_id = body.get("path_id")
    if not path_id:
        return _err("path_id required", 400)
    current = int(body.get("current_step_index") or 0)
    force = bool(body.get("force"))
    ensure_all = body.get("ensure_all") is not False

    with learn_db() as conn:
        steps = conn.execute(
            "SELECT id, title, content, order_index FROM learning_steps "
            "WHERE path_id = %s ORDER BY order_index ASC",
            (path_id,),
        ).fetchall()
        path = conn.execute(
            "SELECT topic, tags, user_id, is_public FROM learning_paths WHERE id = %s",
            (path_id,),
        ).fetchone()

    if not steps or len(steps) < 2:
        return _json({"ok": False, "eligible": False, "reason": "too_few_steps"})
    if path and path.get("user_id") and str(path["user_id"]) != str(user.id):
        return _json(
            {
                "ok": False,
                "eligible": False,
                "reason": "not_owner",
                "message": "Copy to your projects before generating assessments",
            }
        )

    n = len(steps)
    window = 5
    late_unlock = max(0, n - min(window, n))
    early_steps = steps[: min(window, n)]
    late_steps = steps[max(0, n - min(window, n)) :]
    stage_names = ["early", "late"] if ensure_all else ["early"]

    # ensure blueprint
    with learn_db() as conn:
        bp = conn.execute(
            "SELECT * FROM tutorial_assessment_blueprints "
            "WHERE path_id = %s AND status = 'active' LIMIT 1",
            (path_id,),
        ).fetchone()
        if not bp:
            cfg = {
                "mode": "early_late_windows",
                "total_questions_target": 15,
                "topic": path.get("topic") if path else None,
                "tags": (path.get("tags") if path else None) or [],
                "stages": {
                    "early": {
                        "label": "前半测评（前 5 章）",
                        "unlock_step_index": 0,
                        "question_count": 7,
                    },
                    "late": {
                        "label": "后半测评（后 5 章）",
                        "unlock_step_index": late_unlock,
                        "question_count": 8,
                    },
                },
            }
            bp = conn.execute(
                "INSERT INTO tutorial_assessment_blueprints "
                "(path_id, trigger_step_index, trigger_ratio, assessment_config, status) "
                "VALUES (%s, %s, %s, %s::jsonb, 'active') RETURNING *",
                (path_id, late_unlock, 0.5, json.dumps(cfg)),
            ).fetchone()

    cfg = bp.get("assessment_config") or {}
    if isinstance(cfg, str):
        cfg = json.loads(cfg)
    stages_cfg = cfg.get("stages") or {}
    stage_results = []

    for stage in stage_names:
        sc = stages_cfg.get(stage) or {}
        unlock_at = int(
            sc.get("unlock_step_index")
            if sc.get("unlock_step_index") is not None
            else (late_unlock if stage == "late" else 0)
        )
        # Chapter-gated unlock removed — both early/late are always available.
        unlocked = True
        q_count = int(sc.get("question_count") or (7 if stage == "early" else 8))
        label = sc.get("label") or stage
        window_steps = early_steps if stage == "early" else late_steps

        with learn_db() as conn:
            assessment = conn.execute(
                "SELECT * FROM tutorial_assessments "
                "WHERE user_id = %s AND path_id = %s AND stage = %s "
                "ORDER BY created_at DESC LIMIT 1",
                (user.id, path_id, stage),
            ).fetchone()

            if (
                assessment
                and assessment.get("status") in ("evaluated", "skipped")
                and not force
            ):
                questions = conn.execute(
                    "SELECT * FROM assessment_questions WHERE assessment_id = %s "
                    "ORDER BY sort_order",
                    (assessment["id"],),
                ).fetchall()
                attempts = conn.execute(
                    "SELECT id, question_id, answer, hints_used, submitted_at "
                    "FROM assessment_attempts WHERE assessment_id = %s "
                    "ORDER BY submitted_at ASC",
                    (assessment["id"],),
                ).fetchall()
                q_results = conn.execute(
                    "SELECT * FROM assessment_question_results "
                    "WHERE assessment_id = %s ORDER BY created_at DESC",
                    (assessment["id"],),
                ).fetchall()
                # Keep latest grade per question
                latest_by_q: dict[str, dict[str, Any]] = {}
                for row in q_results:
                    qid = str(row.get("question_id") or "")
                    if qid and qid not in latest_by_q:
                        latest_by_q[qid] = dict(row)
                evaluation = conn.execute(
                    "SELECT * FROM assessment_evaluations "
                    "WHERE assessment_id = %s "
                    "ORDER BY evaluated_at DESC NULLS LAST LIMIT 1",
                    (assessment["id"],),
                ).fetchone()
                stage_results.append(
                    {
                        "stage": stage,
                        "label": label,
                        "unlock_step_index": unlock_at,
                        "unlocked": True,
                        "assessment": dict(assessment),
                        "questions": [_normalize_question_row(q) for q in questions],
                        "status": assessment["status"],
                        "attempts": [dict(a) for a in attempts],
                        "question_results": list(latest_by_q.values()),
                        "evaluation": dict(evaluation) if evaluation else None,
                    }
                )
                continue

            if not assessment:
                assessment = conn.execute(
                    "INSERT INTO tutorial_assessments "
                    "(path_id, user_id, blueprint_id, stage, status, metadata) "
                    "VALUES (%s, %s, %s, %s, 'pending', %s::jsonb) RETURNING *",
                    (
                        path_id,
                        user.id,
                        bp["id"],
                        stage,
                        json.dumps(
                            {
                                "unlock_step_index": unlock_at,
                                "question_count": q_count,
                                "window": "first_5" if stage == "early" else "last_5",
                            }
                        ),
                    ),
                ).fetchone()

            existing_q = conn.execute(
                "SELECT id FROM assessment_questions WHERE assessment_id = %s",
                (assessment["id"],),
            ).fetchall()

        if force or not existing_q:
            summaries = [
                {
                    "title": s["title"],
                    "summary": str(s.get("content") or "")[:240],
                }
                for s in window_steps
            ]
            topic = (cfg.get("topic") or (path.get("topic") if path else "") or "topic")
            questions = await _materialize_questions(
                assessment_id=assessment["id"],
                topic=str(topic),
                summaries=summaries,
                count=q_count,
                stage=stage,
            )
            with learn_db() as conn:
                assessment = (
                    conn.execute(
                        "UPDATE tutorial_assessments SET status = 'ready', "
                        "updated_at = now() WHERE id = %s RETURNING *",
                        (assessment["id"],),
                    ).fetchone()
                    or assessment
                )
        else:
            with learn_db() as conn:
                questions = [
                    _normalize_question_row(q)
                    for q in conn.execute(
                        "SELECT * FROM assessment_questions WHERE assessment_id = %s "
                        "ORDER BY sort_order",
                        (assessment["id"],),
                    ).fetchall()
                ]
                if assessment.get("status") == "pending":
                    assessment = (
                        conn.execute(
                            "UPDATE tutorial_assessments SET status = 'ready', "
                            "updated_at = now() WHERE id = %s RETURNING *",
                            (assessment["id"],),
                        ).fetchone()
                        or assessment
                    )

        q_list = questions if isinstance(questions, list) else []
        q_list = [_normalize_question_row(q) for q in q_list]

        stage_results.append(
            {
                "stage": stage,
                "label": label,
                "unlock_step_index": unlock_at,
                "unlocked": unlocked,
                "assessment": dict(assessment),
                "questions": q_list,
                "status": assessment.get("status"),
                "attempts": [],
                "question_results": [],
                "evaluation": None,
            }
        )

    total_q = sum(len(s.get("questions") or []) for s in stage_results)
    primary = next(
        (
            s
            for s in stage_results
            if s["unlocked"] and s.get("status") not in ("evaluated", "skipped")
        ),
        stage_results[0] if stage_results else None,
    )
    return _json(
        {
            "ok": True,
            "eligible": True,
            "stages": stage_results,
            "total_questions": total_q,
            "total_target": 15,
            "assessment": primary["assessment"] if primary else None,
            "questions": primary["questions"] if primary else [],
        }
    )


def _normalize_question_content(qc: Any, rubric: Any = None) -> dict[str, Any]:
    """FE expects options: string[] + correct_option_index (not {id,text})."""
    content = _as_dict(qc) if not isinstance(qc, dict) else dict(qc or {})
    rubric_d = _as_dict(rubric) if rubric is not None else {}
    raw_opts = content.get("options")
    opts: list[str] = []
    id_to_idx: dict[str, int] = {}
    if isinstance(raw_opts, list):
        for i, opt in enumerate(raw_opts):
            if isinstance(opt, dict):
                text = str(opt.get("text") or opt.get("label") or opt.get("id") or "")
                oid = str(opt.get("id") or i)
                id_to_idx[oid] = len(opts)
                id_to_idx[oid.lower()] = len(opts)
                opts.append(text)
            else:
                id_to_idx[str(i)] = len(opts)
                id_to_idx[chr(ord("a") + len(opts))] = len(opts)
                opts.append(str(opt))

    correct_idx = content.get("correct_option_index")
    if correct_idx is None and opts:
        answer = content.get("answer") or rubric_d.get("correct") or []
        if not isinstance(answer, list):
            answer = [answer]
        for a in answer:
            key = str(a)
            if key in id_to_idx:
                correct_idx = id_to_idx[key]
                break
            if key.isdigit() and int(key) < len(opts):
                correct_idx = int(key)
                break
        if correct_idx is None:
            correct_idx = 0

    out = {
        "prompt": content.get("prompt") or content.get("stem") or "（题目）",
    }
    if opts:
        out["options"] = opts
        out["correct_option_index"] = int(correct_idx or 0)
    return out


def _normalize_question_row(row: dict[str, Any] | Any) -> dict[str, Any]:
    q = dict(row)
    q["question_content"] = _normalize_question_content(
        q.get("question_content"), q.get("answer_rubric")
    )
    return q


async def _materialize_questions(
    *,
    assessment_id: str,
    topic: str,
    summaries: list[dict[str, str]],
    count: int,
    stage: str,
) -> list[dict[str, Any]]:
    outline = "\n".join(
        f"- {s['title']}: {s['summary']}" for s in summaries
    )
    parsed = await llm.chat_json(
        [
            {
                "role": "system",
                "content": (
                    "You create tutorial quiz questions. Chinese unless asked otherwise. "
                    "JSON only."
                ),
            },
            {
                "role": "user",
                "content": f"""Topic: {topic}
Stage: {stage}
Steps covered:
{outline}

Create exactly {count} questions (mix single_choice and short_answer).
For single_choice, options MUST be plain strings; correct_option_index is 0-based.
JSON:
{{"questions":[
  {{"question_type":"single_choice","cognitive_level":"understand","difficulty_level":2,
    "question_content":{{"prompt":"...","options":["选项A","选项B","选项C"],"correct_option_index":0}},
    "answer_rubric":{{"explanation":"..."}},
    "knowledge_key":"k1","max_score":1}},
  {{"question_type":"short_answer","cognitive_level":"apply","difficulty_level":2,
    "question_content":{{"prompt":"..."}},
    "answer_rubric":{{"keywords":["..."],"explanation":"..."}},
    "knowledge_key":"k2","max_score":1}}
]}}""",
            },
        ],
        max_tokens=3500,
        temperature=0.4,
    )
    raw_qs = (parsed.get("questions") or [])[:count]
    out: list[dict[str, Any]] = []
    with learn_db() as conn:
        conn.execute(
            "DELETE FROM assessment_questions WHERE assessment_id = %s",
            (assessment_id,),
        )
        for i, q in enumerate(raw_qs):
            rubric = q.get("answer_rubric") or {}
            qc = _normalize_question_content(
                q.get("question_content") or {"prompt": str(q.get("prompt") or "…")},
                rubric,
            )
            qtype = q.get("question_type") or (
                "single_choice" if qc.get("options") else "short_answer"
            )
            row = conn.execute(
                "INSERT INTO assessment_questions "
                "(assessment_id, knowledge_key, question_type, cognitive_level, "
                "question_content, answer_rubric, difficulty_level, max_score, sort_order) "
                "VALUES (%s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, %s, %s) RETURNING *",
                (
                    assessment_id,
                    q.get("knowledge_key") or f"{stage}_q{i+1}",
                    qtype,
                    q.get("cognitive_level") or "understand",
                    json.dumps(qc, ensure_ascii=False),
                    json.dumps(rubric, ensure_ascii=False),
                    int(q.get("difficulty_level") or 2),
                    float(q.get("max_score") or 1),
                    i,
                ),
            ).fetchone()
            out.append(_normalize_question_row(row))
    return out


async def _submit_assessment(body: dict[str, Any], user: UserCtx) -> Response:
    """Persist answers; auto-grade objective items (FE sends answers[])."""
    assessment_id = body.get("assessment_id")
    if not assessment_id:
        return _err("assessment_id required", 400)

    skipped = bool(body.get("skipped"))
    raw_answers = body.get("answers") or body.get("response") or []

    with learn_db() as conn:
        assessment = conn.execute(
            "SELECT * FROM tutorial_assessments WHERE id = %s",
            (assessment_id,),
        ).fetchone()
        if not assessment:
            return _err("assessment not found", 404)
        if str(assessment.get("user_id")) != str(user.id):
            return _err("forbidden", 403)
        questions = [
            _normalize_question_row(q)
            for q in conn.execute(
                "SELECT * FROM assessment_questions WHERE assessment_id = %s "
                "ORDER BY sort_order",
                (assessment_id,),
            ).fetchall()
        ]

    if skipped:
        with learn_db() as conn:
            conn.execute(
                "UPDATE tutorial_assessments SET status = 'skipped', updated_at = now() "
                "WHERE id = %s",
                (assessment_id,),
            )
        return _json(
            {
                "ok": True,
                "skipped": True,
                "drives_mastery": False,
                "message": "Skip writes no positive mastery evidence",
            }
        )

    # FE: [{question_id, answer: {text, selected_index}, hints_used}]
    answer_by_q: dict[str, Any] = {}
    if isinstance(raw_answers, list):
        for item in raw_answers:
            if not isinstance(item, dict):
                continue
            qid = str(item.get("question_id") or "")
            if qid:
                answer_by_q[qid] = item.get("answer") or {
                    "text": item.get("text") or ""
                }
    elif isinstance(raw_answers, dict):
        answer_by_q = {str(k): v for k, v in raw_answers.items()}

    if not answer_by_q:
        return _err("answers required (or skipped=true)", 400)

    results: list[dict[str, Any]] = []
    attempts_out: list[dict[str, Any]] = []
    total = 0.0
    max_total = 0.0
    overall = 0.0

    with learn_db() as conn:
        for q in questions:
            qid = str(q["id"])
            ans = answer_by_q.get(qid) or {}
            if not isinstance(ans, dict):
                ans = {"text": str(ans)}
            qc = q.get("question_content") or {}
            max_score = float(q.get("max_score") or 1)
            max_total += max_score
            score = 0.0
            result = "failed"
            qtype = str(q.get("question_type") or "").lower().strip()
            opts = qc.get("options") if isinstance(qc, dict) else None
            # DB/LLM historically emit mcq / single_choice / multiple_choice; treat
            # any item with options (+ selected_index) as objective.
            is_choice = bool(opts) or qtype in {
                "single_choice",
                "multiple_choice",
                "single",
                "mcq",
                "choice",
                "multi_choice",
            }

            if is_choice and opts:
                want = qc.get("correct_option_index")
                got = ans.get("selected_index")
                if got is not None and want is not None and int(got) == int(want):
                    score = max_score
                    result = "demonstrated"
                elif got is not None:
                    result = "failed"
                else:
                    result = "uncertain"
            else:
                text = str(ans.get("text") or "").strip()
                if text:
                    score = max_score * 0.7
                    result = "partially_demonstrated"
                else:
                    result = "uncertain"

            total += score
            event_id = str(uuid.uuid4())
            attempt = conn.execute(
                "INSERT INTO assessment_attempts "
                "(question_id, assessment_id, user_id, answer, hints_used, event_id, "
                "submitted_at) "
                "VALUES (%s, %s, %s, %s::jsonb, %s, %s, now()) RETURNING *",
                (
                    qid,
                    assessment_id,
                    user.id,
                    json.dumps(ans, ensure_ascii=False),
                    0,
                    event_id,
                ),
            ).fetchone()
            attempts_out.append(dict(attempt))
            qr = conn.execute(
                "INSERT INTO assessment_question_results "
                "(assessment_id, question_id, attempt_id, user_id, answer_snapshot, "
                "knowledge_key, result, score, grading_mode) "
                "VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s) RETURNING *",
                (
                    assessment_id,
                    qid,
                    attempt["id"],
                    user.id,
                    json.dumps(ans, ensure_ascii=False),
                    q.get("knowledge_key"),
                    result,
                    score / max_score if max_score else 0,
                    "rule",
                ),
            ).fetchone()
            results.append(dict(qr))

        last_attempt_id = attempts_out[-1]["id"] if attempts_out else None
        if not last_attempt_id:
            return _err("no attempts to evaluate", 400)

        conn.execute(
            "UPDATE tutorial_assessments SET status = 'evaluated', updated_at = now() "
            "WHERE id = %s",
            (assessment_id,),
        )
        overall = total / max_total if max_total else 0
        evaluation = conn.execute(
            "INSERT INTO assessment_evaluations "
            "(attempt_id, assessment_id, total_score, dimensions, strengths, weaknesses, "
            "misconceptions, confidence, drives_mastery, evaluator_model) "
            "VALUES (%s, %s, %s, %s::jsonb, %s::jsonb, %s::jsonb, %s::jsonb, %s, %s, %s) "
            "RETURNING *",
            (
                last_attempt_id,
                assessment_id,
                overall,
                json.dumps(
                    _json_safe(
                        {
                            "overall": overall,
                            "per_question": [
                                {
                                    "question_id": r.get("question_id"),
                                    "result": r.get("result"),
                                    "score": r.get("score"),
                                    "knowledge_key": r.get("knowledge_key"),
                                    "answer_snapshot": r.get("answer_snapshot"),
                                }
                                for r in results
                            ],
                        }
                    ),
                    ensure_ascii=False,
                ),
                json.dumps([]),
                json.dumps([]),
                json.dumps([]),
                0.6,
                overall >= 0.6,
                "study-api-rule",
            ),
        ).fetchone()

    return _json(
        {
            "ok": True,
            "attempts": attempts_out,
            "question_results": results,
            "evaluation": dict(evaluation) if evaluation else None,
            "total_score": overall,
            "max_score": 1,
        }
    )


async def _generate_tutorial_assessment(body: dict[str, Any], user: UserCtx) -> Response:
    """Blueprint-only path used after plan generation — create/refresh blueprint."""
    path_id = body.get("path_id") or body.get("pathId")
    if not path_id:
        return _err("path_id required", 400)
    # reuse trigger with ensure_all
    return await _trigger_assessment(
        {
            "path_id": path_id,
            "current_step_index": body.get("current_step_index") or 0,
            "ensure_all": True,
            "force": bool(body.get("force")),
        },
        user,
    )


# ── non-LLM / stubs still needed so UI doesn't 503 ───────────────────


def _sid(value: Any) -> str | None:
    if value is None:
        return None
    return str(value)


async def _capability_map(body: dict[str, Any], user: UserCtx) -> Response:
    """Domain tree + L0–L5 / mastery / evidence — port of get-capability-map Edge."""
    _ = body
    with learn_db() as conn:
        domains = conn.execute(
            "SELECT * FROM capability_domains "
            "ORDER BY level ASC, sort_order ASC"
        ).fetchall()
        mappings = conn.execute(
            "SELECT * FROM capability_knowledge_mapping"
        ).fetchall()
        skills = conn.execute(
            "SELECT * FROM user_skill_profiles WHERE user_id = %s::uuid",
            (user.id,),
        ).fetchall()
        mastery_rows = conn.execute(
            "SELECT * FROM user_knowledge_mastery WHERE user_id = %s::uuid",
            (user.id,),
        ).fetchall()
        evidence_rows = conn.execute(
            """
            SELECT * FROM profile_evidence
            WHERE user_id = %s::uuid
              AND dimension = ANY(%s)
            ORDER BY created_at DESC NULLS LAST
            LIMIT 100
            """,
            (user.id, ["mastery", "skill"]),
        ).fetchall()

    skill_by_key = {str(r["skill_key"]): dict(r) for r in skills}
    mastery_by_key = {str(r["knowledge_key"]): dict(r) for r in mastery_rows}
    keys_by_domain: dict[str, list[dict[str, Any]]] = {}
    for m in mappings:
        did = _sid(m["domain_id"])
        if not did:
            continue
        keys_by_domain.setdefault(did, []).append(dict(m))

    nodes: list[dict[str, Any]] = []
    for d in domains:
        d = dict(d)
        did = _sid(d["id"]) or ""
        slug = str(d.get("slug") or "")
        skill = skill_by_key.get(f"domain:{slug}") or skill_by_key.get(slug)
        mapped = keys_by_domain.get(did) or []
        meta = _as_dict((skill or {}).get("metadata"))

        evidence_count = int((skill or {}).get("evidence_count") or 0)
        mastery_score = float(
            meta.get("mastery_score")
            if meta.get("mastery_score") is not None
            else (
                (skill or {}).get("verified_level")
                if (skill or {}).get("verified_level") is not None
                else (skill or {}).get("observed_level") or 0
            )
        )
        confidence = float(
            meta.get("level_confidence")
            if meta.get("level_confidence") is not None
            else (skill or {}).get("confidence") or 0
        )
        level = meta.get("level")
        level_num = meta.get("level_num")
        weak_keys: list[Any] = (
            list(meta["weak_keys"]) if isinstance(meta.get("weak_keys"), list) else []
        )
        last_assessed = (skill or {}).get("last_assessed_at")

        if not skill and mapped:
            w_sum = 0.0
            w = 0.0
            ev = 0
            weak: list[str] = []
            for m in mapped:
                mast = mastery_by_key.get(str(m.get("knowledge_key") or ""))
                if not mast:
                    continue
                imp = float(m.get("importance") or 1) * (1.4 if m.get("is_core") else 1.0)
                w_sum += float(mast.get("mastery_score") or 0) * imp
                w += imp
                ev += int(mast.get("evidence_count") or 0)
                if float(mast.get("mastery_score") or 0) < 45:
                    weak.append(str(m.get("knowledge_key")))
                lv = mast.get("last_verified_at")
                if lv and (not last_assessed or lv > last_assessed):
                    last_assessed = lv
            evidence_count = ev
            if w > 0:
                mastery_score = round((w_sum / w) * 10) / 10
                confidence = min(1.0, ev / 6)
                if ev < 1:
                    level_num = 0
                elif mastery_score >= 70:
                    level_num = 3
                elif mastery_score >= 40:
                    level_num = 2
                elif mastery_score >= 20:
                    level_num = 1
                else:
                    level_num = 0
                level = f"L{level_num}"
                weak_keys.extend(weak)

        if level_num is None:
            if not evidence_count and not mastery_score:
                level_num = 0
                level = "L0"
            else:
                try:
                    level_num = int(str(level or "L0").replace("L", "")) or 0
                except ValueError:
                    level_num = 0
                level = f"L{level_num}"

        mapped_keys = []
        seen_mk: set[str] = set()
        for m in mapped:
            k = m.get("knowledge_key")
            if k and str(k).strip() and str(k) not in seen_mk:
                seen_mk.add(str(k))
                mapped_keys.append(str(k))

        node_evidence: list[dict[str, Any]] = []
        for e in evidence_rows:
            e = dict(e)
            cv = _as_dict(e.get("claim_value"))
            slug_cv = cv.get("domain_slug") or cv.get("skill_key")
            key = cv.get("knowledge_key") or e.get("claim_key")
            claim_key = e.get("claim_key")
            hit = False
            if claim_key in (f"domain:{slug}", slug):
                hit = True
            elif slug_cv in (slug, f"domain:{slug}"):
                hit = True
            elif key and any(str(m.get("knowledge_key")) == str(key) for m in mapped):
                hit = True
            if not hit:
                continue
            la = e.get("created_at")
            node_evidence.append(
                {
                    "id": _sid(e.get("id")),
                    "dimension": e.get("dimension"),
                    "claim_key": e.get("claim_key"),
                    "claim_value": cv,
                    "summary": e.get("summary"),
                    "created_at": la.isoformat() if hasattr(la, "isoformat") else la,
                }
            )
            if len(node_evidence) >= 12:
                break

        uniq_weak: list[str] = []
        seen_w: set[str] = set()
        for wk in weak_keys:
            s = str(wk)
            if s and s not in seen_w:
                seen_w.add(s)
                uniq_weak.append(s)

        nodes.append(
            {
                "id": did,
                "parent_id": _sid(d.get("parent_id")),
                "name": d.get("name"),
                "slug": slug,
                "description": d.get("description"),
                "tree_level": int(d.get("level") or 0),
                "sort_order": int(d.get("sort_order") or 0),
                "level": level or "L0",
                "level_num": int(level_num or 0),
                "level_label": "未知" if int(level_num or 0) == 0 else f"L{int(level_num)}",
                "mastery_score": float(mastery_score or 0),
                "confidence": float(confidence or 0),
                "evidence_count": int(evidence_count or 0),
                "weak_keys": uniq_weak[:8],
                "mapped_keys": mapped_keys,
                "last_assessed_at": (
                    last_assessed.isoformat()
                    if hasattr(last_assessed, "isoformat")
                    else last_assessed
                ),
                "evidence": node_evidence,
            }
        )

    by_parent: dict[str | None, list[dict[str, Any]]] = {}
    for n in nodes:
        pid = n.get("parent_id")
        by_parent.setdefault(pid, []).append(n)

    def attach(n: dict[str, Any]) -> dict[str, Any]:
        kids = [attach(c) for c in by_parent.get(n["id"], [])]
        return {**n, "children": kids}

    tree = [attach(n) for n in by_parent.get(None, [])]
    known = sum(1 for n in nodes if int(n.get("level_num") or 0) > 0)
    unknown = sum(1 for n in nodes if int(n.get("level_num") or 0) == 0)

    return _json(
        {
            "ok": True,
            "tree": tree,
            "nodes": nodes,
            "summary": {
                "known": known,
                "unknown": unknown,
                "total": len(nodes),
            },
        }
    )


async def _ingest_event(body: dict[str, Any], user: UserCtx) -> Response:
    """Compat for emitLearningEvent → ingest-learning-event."""
    event_id = str(body.get("event_id") or body.get("eventId") or uuid.uuid4())
    event_type = body.get("event_type") or body.get("eventType") or "unknown"
    occurred_at = body.get("occurred_at") or body.get("occurredAt")
    source = body.get("source") or "client"
    schema_version = int(body.get("schema_version") or 1)
    context = body.get("context") if isinstance(body.get("context"), dict) else {}
    payload = body.get("payload") if isinstance(body.get("payload"), dict) else {}

    try:
        with learn_db() as conn:
            try:
                conn.execute(
                    "INSERT INTO learning_events "
                    "(event_id, user_id, event_type, occurred_at, context, payload, "
                    "source, schema_version) "
                    "VALUES (%s, %s::uuid, %s, COALESCE(%s::timestamptz, now()), "
                    "%s::jsonb, %s::jsonb, %s, %s)",
                    (
                        event_id,
                        user.id,
                        event_type,
                        occurred_at,
                        json.dumps(context),
                        json.dumps(payload),
                        source,
                        schema_version,
                    ),
                )
            except Exception as exc:
                # Unique (user_id, event_id) → idempotent success
                msg = str(exc).lower()
                if "unique" in msg or "duplicate" in msg:
                    return _json({"ok": True, "deduped": True, "event_id": event_id})
                raise
    except Exception as exc:
        return _err(f"ingest failed: {exc}", 500)

    if body.get("trigger_aggregate"):
        try:
            await _aggregate_learner_profile(
                {"user_id": user.id, "since_hours": 168}, user
            )
        except Exception:
            pass

    return _json({"ok": True, "deduped": False, "event_id": event_id})


def _plan_row_public(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    out = dict(row)
    # jsonb may already be list/dict via psycopg
    for key in ("features", "limits", "metadata"):
        if key in out:
            out[key] = _json_safe(out[key])
            if key == "features" and isinstance(out[key], str):
                try:
                    out[key] = json.loads(out[key])
                except json.JSONDecodeError:
                    out[key] = []
    return out


async def _get_subscription(body: dict[str, Any], user: UserCtx) -> Response:
    """Public plans + active subscription. Never touches learning data."""
    try:
        with learn_db() as conn:
            plans = conn.execute(
                """
                SELECT *
                FROM subscription_plans
                WHERE is_public = true
                ORDER BY sort_order ASC NULLS LAST, code ASC
                """
            ).fetchall()
            plan_rows = [_plan_row_public(dict(r)) for r in (plans or [])]

            sub = conn.execute(
                """
                SELECT *
                FROM user_subscriptions
                WHERE user_id = %s::uuid AND status = 'active'
                ORDER BY updated_at DESC NULLS LAST
                LIMIT 1
                """,
                (user.id,),
            ).fetchone()

            if not sub:
                # Ensure default Free only when user has no active plan.
                # Do not overwrite paid/preview plans; do not touch learning tables.
                try:
                    sub = conn.execute(
                        """
                        INSERT INTO user_subscriptions (
                          user_id, plan_code, status, payment_status,
                          billing_interval, source, metadata
                        ) VALUES (
                          %s::uuid, 'free', 'active', 'none',
                          'none', 'default',
                          %s::jsonb
                        )
                        RETURNING *
                        """,
                        (
                            user.id,
                            json.dumps({"note": "auto_default_free"}),
                        ),
                    ).fetchone()
                    conn.commit()
                except Exception:
                    conn.rollback()
                    sub = conn.execute(
                        """
                        SELECT *
                        FROM user_subscriptions
                        WHERE user_id = %s::uuid AND status = 'active'
                        ORDER BY updated_at DESC NULLS LAST
                        LIMIT 1
                        """,
                        (user.id,),
                    ).fetchone()

            sub_row = dict(sub) if sub else None
            plan_code = (sub_row or {}).get("plan_code")
            plan = next((p for p in plan_rows if p and p.get("code") == plan_code), None)
            if not plan:
                plan = next((p for p in plan_rows if p and p.get("is_default")), None)

            return _json(
                {
                    "ok": True,
                    "plans": plan_rows,
                    "subscription": _json_safe(sub_row),
                    "plan": plan,
                    "payment_gateway_enabled": False,
                }
            )
    except Exception as exc:
        return _err(f"get-subscription failed: {exc}", 500)


async def _set_subscription(body: dict[str, Any], user: UserCtx) -> Response:
    """
    Switch plan preview without payment gateway.
    Only mutates user_subscriptions rows — never deletes learning / DNA / steps.
    """
    plan_code = str(body.get("plan_code") or "").strip()
    billing_interval = str(body.get("billing_interval") or "monthly").strip()
    if not plan_code:
        return _err("plan_code required", 400)

    try:
        with learn_db() as conn:
            plan = conn.execute(
                """
                SELECT *
                FROM subscription_plans
                WHERE code = %s AND is_public = true
                LIMIT 1
                """,
                (plan_code,),
            ).fetchone()
            if not plan:
                return _err("plan_not_found", 404)
            plan_row = _plan_row_public(dict(plan)) or {}

            period = str(plan_row.get("billing_period") or "monthly")
            if period in ("lifetime", "none"):
                interval = period
            elif billing_interval == "yearly":
                interval = "yearly"
            else:
                interval = "monthly"

            payment_status = "none" if plan_code == "free" else "unpaid"
            period_end = None
            if period not in ("lifetime", "none") and plan_code != "free":
                from datetime import timedelta

                days = 365 if interval == "yearly" else 30
                period_end = datetime.now(timezone.utc) + timedelta(days=days)

            # Soft-cancel previous active subscription only (keep history rows).
            conn.execute(
                """
                UPDATE user_subscriptions
                SET status = 'canceled',
                    canceled_at = now(),
                    updated_at = now()
                WHERE user_id = %s::uuid AND status = 'active'
                """,
                (user.id,),
            )

            meta = {
                "payment_gateway_enabled": False,
                "note": (
                    "preview_subscribe_without_checkout"
                    if payment_status == "unpaid"
                    else "switched_to_free"
                ),
                "requested_at": datetime.now(timezone.utc).isoformat(),
            }
            sub = conn.execute(
                """
                INSERT INTO user_subscriptions (
                  user_id, plan_code, status, payment_status,
                  billing_interval, started_at, current_period_end,
                  source, metadata
                ) VALUES (
                  %s::uuid, %s, 'active', %s,
                  %s, now(), %s,
                  'pricing_page', %s::jsonb
                )
                RETURNING *
                """,
                (
                    user.id,
                    plan_code,
                    payment_status,
                    interval,
                    period_end,
                    json.dumps(meta),
                ),
            ).fetchone()
            conn.commit()

            return _json(
                {
                    "ok": True,
                    "subscription": _json_safe(dict(sub) if sub else None),
                    "plan": plan_row,
                    "payment_gateway_enabled": False,
                    "message": (
                        "已切换到预览订阅（支付渠道尚未接入，学习数据完整保留）"
                        if payment_status == "unpaid"
                        else "已切换到免费版（历史学习与测评数据完整保留）"
                    ),
                }
            )
    except Exception as exc:
        return _err(f"set-subscription failed: {exc}", 500)


def _default_legacy_flat(foundation_profile: dict[str, Any] | None) -> dict[str, Any]:
    p = foundation_profile or {}
    return {
        "avgCompletionTime": 0,
        "learningVelocity": "normal",
        "optimalSessionLength": 15,
        "preferredDifficulty": 3,
        "difficultyGap": 0,
        "avgSuccessRate": 0,
        "prefersAudio": False,
        "prefersVisual": False,
        "prefersText": True,
        "preferredLearningTimes": [],
        "devicePreference": None,
        "hintUsageRate": 0,
        "skipRate": 0,
        "exampleUsageRate": 0,
        "remediationFrequency": 0,
        "failureRecoveryRate": 0,
        "conceptsNeedingRemediation": [],
        "totalLearningTimeMinutes": int(p.get("total_learning_time_minutes") or 0),
        "dailyAverageMinutes": 0,
        "longestStreakDays": int(p.get("longest_streak_days") or 0),
        "currentStreakDays": int(p.get("learning_streak_days") or 0),
        "mostEngagedTopics": [],
        "leastEngagedTopics": [],
    }


def _as_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _clamp01(n: float) -> float:
    return max(0.0, min(1.0, n))


def _round(n: float, digits: int = 2) -> float:
    return round(float(n), digits)


def _live_dna_metrics(conn: Any, user_id: str) -> dict[str, Any]:
    """Recompute independence / persistence / hint / avg mastery from live tables."""
    # Pull only capability-relevant types — recommendation_impressed floods the table.
    events = conn.execute(
        """
        SELECT event_type, payload
        FROM learning_events
        WHERE user_id = %s::uuid
          AND occurred_at >= now() - interval '90 days'
          AND event_type = ANY(%s)
        ORDER BY occurred_at DESC
        LIMIT 2000
        """,
        (
            user_id,
            [
                "task_completed",
                "task_failed",
                "task_attempted",
                "hint_requested",
                "content_completed",
            ],
        ),
    ).fetchall()

    independent = 0
    assisted = 0
    failures = 0
    hint_events = 0
    attemptish = 0
    for e in events:
        et = e["event_type"]
        payload = _as_dict(e["payload"])
        if et == "task_completed":
            attemptish += 1
            if float(payload.get("hints_used") or 0) > 0:
                assisted += 1
            else:
                independent += 1
        elif et == "task_failed":
            failures += 1
            attemptish += 1
        elif et == "task_attempted":
            attemptish += 1
        elif et == "hint_requested":
            hint_events += 1

    independence = _round(
        _clamp01(independent / max(independent + assisted + 1, 1)), 2
    )
    persistence = _round(
        _clamp01((independent + assisted) / max(failures + independent + assisted, 1)),
        2,
    )

    prog = conn.execute(
        """
        SELECT COALESCE(SUM(hints_requested), 0)::float AS hints,
               COALESCE(SUM(COALESCE(attempts_count, 1)), 0)::float AS attempts
        FROM progress_tracking
        WHERE user_id = %s::uuid
        """,
        (user_id,),
    ).fetchone()
    prog_hints = float((prog or {}).get("hints") or 0)
    prog_attempts = float((prog or {}).get("attempts") or 0)
    if prog_hints > 0 and prog_attempts > 0:
        hint_dependency = _round(prog_hints / prog_attempts, 2)
    else:
        hint_dependency = _round(
            hint_events / max(attemptish + hint_events, 1), 2
        )

    mastery = conn.execute(
        """
        SELECT COUNT(*)::int AS tracked,
               AVG(mastery_score)::float AS avg_all,
               AVG(mastery_score) FILTER (
                 WHERE knowledge_key ~ '^(concept|skill):'
               )::float AS avg_concept
        FROM user_knowledge_mastery
        WHERE user_id = %s::uuid
        """,
        (user_id,),
    ).fetchone()
    tracked = int((mastery or {}).get("tracked") or 0)
    avg_concept = (mastery or {}).get("avg_concept")
    avg_all = (mastery or {}).get("avg_all")
    avg_mastery = None
    if avg_concept is not None:
        avg_mastery = _round(float(avg_concept), 1)
    elif avg_all is not None:
        avg_mastery = _round(float(avg_all), 1)

    return {
        "independence": independence,
        "persistence": persistence,
        "hint_dependency": hint_dependency,
        "avg_mastery": avg_mastery,
        "tracked_keys": tracked,
        "event_count": len(events),
        "independent_n": independent,
        "assisted_n": assisted,
        "hint_events": hint_events,
    }


async def _aggregate_learner_profile(body: dict[str, Any], user: UserCtx) -> Response:
    """Light refresh of capability + mastery_summary + learning_dna (compat)."""
    target = str(body.get("user_id") or user.id)
    if target != user.id:
        target = user.id

    with learn_db() as conn:
        live = _live_dna_metrics(conn, target)
        snap = conn.execute(
            "SELECT * FROM user_learning_profiles WHERE user_id = %s::uuid",
            (target,),
        ).fetchone()
        snap_d = dict(snap) if snap else {}

        capability = _as_dict(snap_d.get("capability"))
        capability["independence"] = live["independence"]
        capability["persistence"] = live["persistence"]
        capability["hint_dependency"] = live["hint_dependency"]

        mastery_summary = _as_dict(snap_d.get("mastery_summary"))
        if live["avg_mastery"] is not None:
            mastery_summary["avg_mastery"] = live["avg_mastery"]
        if live["tracked_keys"]:
            mastery_summary["tracked_keys"] = live["tracked_keys"]

        learning_dna = _as_dict(snap_d.get("learning_dna"))
        learning_dna["independence"] = live["independence"]
        learning_dna["persistence"] = live["persistence"]

        legacy = _as_dict(snap_d.get("legacy_flat"))
        legacy["hintUsageRate"] = live["hint_dependency"]
        legacy["avgSuccessRate"] = capability.get("avg_success_rate") or legacy.get(
            "avgSuccessRate", 0
        )

        if snap:
            conn.execute(
                """
                UPDATE user_learning_profiles SET
                  capability = %s::jsonb,
                  mastery_summary = %s::jsonb,
                  learning_dna = %s::jsonb,
                  legacy_flat = %s::jsonb,
                  last_aggregated_at = now(),
                  updated_at = now()
                WHERE user_id = %s::uuid
                """,
                (
                    json.dumps(capability),
                    json.dumps(mastery_summary),
                    json.dumps(learning_dna),
                    json.dumps(legacy),
                    target,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO user_learning_profiles
                  (user_id, capability, mastery_summary, learning_dna, legacy_flat,
                   last_aggregated_at, profile_version)
                VALUES (%s::uuid, %s::jsonb, %s::jsonb, %s::jsonb, %s::jsonb, now(), 1)
                """,
                (
                    target,
                    json.dumps(capability),
                    json.dumps(mastery_summary),
                    json.dumps(learning_dna),
                    json.dumps(legacy or _default_legacy_flat(None)),
                ),
            )

    return _json({"ok": True, "live": live})


async def _user_learning_profile(body: dict[str, Any], user: UserCtx) -> Response:
    """Read Learner DNA from user_learning_profiles (migrated data)."""
    _ = body
    with learn_db() as conn:
        snapshot = conn.execute(
            "SELECT * FROM user_learning_profiles WHERE user_id = %s::uuid",
            (user.id,),
        ).fetchone()
        foundation_profile = conn.execute(
            "SELECT * FROM user_profiles WHERE user_id = %s::uuid",
            (user.id,),
        ).fetchone()

        last_agg = (dict(snapshot) if snapshot else {}).get("last_aggregated_at")
        stale = True
        if last_agg is not None:
            try:
                age_s = (datetime.now(timezone.utc) - last_agg).total_seconds()
                stale = age_s > 6 * 3600
            except Exception:
                stale = True

        # Soft refresh when stale / missing, then re-read
        if stale or not snapshot:
            try:
                _live_dna_metrics(conn, user.id)  # ensure DB reachable
            except Exception:
                pass

    if stale or not snapshot:
        try:
            await _aggregate_learner_profile({"user_id": user.id}, user)
            with learn_db() as conn:
                snapshot = conn.execute(
                    "SELECT * FROM user_learning_profiles WHERE user_id = %s::uuid",
                    (user.id,),
                ).fetchone()
                foundation_profile = foundation_profile or conn.execute(
                    "SELECT * FROM user_profiles WHERE user_id = %s::uuid",
                    (user.id,),
                ).fetchone()
            stale = False
        except Exception:
            pass

    snap = dict(snapshot) if snapshot else {}
    foundation = dict(foundation_profile) if foundation_profile else {}
    last_agg = snap.get("last_aggregated_at")

    legacy = _as_dict(snap.get("legacy_flat")) or _default_legacy_flat(foundation)
    if foundation:
        if not legacy.get("totalLearningTimeMinutes"):
            legacy["totalLearningTimeMinutes"] = int(
                foundation.get("total_learning_time_minutes") or 0
            )
        if not legacy.get("currentStreakDays"):
            legacy["currentStreakDays"] = int(
                foundation.get("learning_streak_days") or 0
            )
        if not legacy.get("longestStreakDays"):
            legacy["longestStreakDays"] = int(
                foundation.get("longest_streak_days") or 0
            )

    dimensions = {
        "foundation": _as_dict(snap.get("foundation")),
        "behavior": _as_dict(snap.get("behavior")),
        "capability": _as_dict(snap.get("capability")),
        "preference": _as_dict(snap.get("preference")),
        "goals": _as_dict(snap.get("goals")),
        "mastery_summary": _as_dict(snap.get("mastery_summary")),
        "learning_dna": _as_dict(snap.get("learning_dna")),
    }

    # Always overlay live metrics so DNA UI is not stuck on stale zeros
    try:
        with learn_db() as conn:
            live = _live_dna_metrics(conn, user.id)
        dimensions["capability"]["independence"] = live["independence"]
        dimensions["capability"]["persistence"] = live["persistence"]
        dimensions["capability"]["hint_dependency"] = live["hint_dependency"]
        dimensions["learning_dna"]["independence"] = live["independence"]
        dimensions["learning_dna"]["persistence"] = live["persistence"]
        if live["avg_mastery"] is not None:
            dimensions["mastery_summary"]["avg_mastery"] = live["avg_mastery"]
        if live["tracked_keys"]:
            dimensions["mastery_summary"]["tracked_keys"] = live["tracked_keys"]
        legacy["hintUsageRate"] = live["hint_dependency"]
    except Exception:
        pass

    return _json(
        {
            "profile": legacy,
            "dimensions": dimensions,
            "confidence": _as_dict(snap.get("confidence")),
            "profile_version": int(snap.get("profile_version") or 1),
            "last_aggregated_at": (
                last_agg.isoformat() if hasattr(last_agg, "isoformat") else last_agg
            ),
            "stale": stale if snap else True,
        }
    )


async def _skill_gaps(body: dict[str, Any], user: UserCtx) -> Response:
    _ = body, user
    # FE treats falsy / missing as empty — do not return a partial object.
    return _json(None)


async def _prompt_insights(body: dict[str, Any], user: UserCtx) -> Response:
    _ = body, user
    return _json({"unansweredQuestions": []})


async def _path_mental_models(body: dict[str, Any], user: UserCtx) -> Response:
    path_id = body.get("pathId") or body.get("path_id")
    topic = body.get("topic") or ""
    lang, lang_name = llm.lang_pair(body)
    parsed = await llm.chat_json(
        [
            {
                "role": "system",
                "content": f"Create mental model image prompts in {lang_name}. JSON only.",
            },
            {
                "role": "user",
                "content": f"""For learning path topic "{topic}", create 4 mental model image prompts.
JSON: {{"models":[{{"title":"...","prompt":"...","description":"..."}}]}}""",
            },
        ],
        max_tokens=1200,
    )
    return _json({"ok": True, "path_id": path_id, **parsed})


async def _mental_model_images(body: dict[str, Any], user: UserCtx) -> Response:
    return _err(
        "图像生成未配置（需要 REPLICATE_API_TOKEN）；提示词已可生成，图片管线待接",
        503,
    )


async def _presentation_image(body: dict[str, Any], user: UserCtx) -> Response:
    return _err("演示图生成未配置（需要 REPLICATE_API_TOKEN）", 503)


async def _openai_tts(body: dict[str, Any], user: UserCtx) -> Response:
    # DeepSeek has no TTS; only works if OPENAI_BASE_URL is real OpenAI or compatible TTS
    text = (body.get("text") or "")[:5000]
    if not text:
        return _err("No text provided", 400)
    base = llm.OPENAI_BASE_URL
    if "deepseek" in base:
        return _err(
            "当前 AI 为 DeepSeek，不支持 TTS；请配置 OpenAI TTS 或关闭语音功能",
            503,
        )
    llm.require_key()
    voice = body.get("voice") or "nova"
    async with __import__("httpx").AsyncClient(timeout=120.0) as client:
        res = await client.post(
            f"{base}/audio/speech",
            headers={
                "Authorization": f"Bearer {llm.OPENAI_API_KEY}",
                "Content-Type": "application/json",
            },
            json={"model": "tts-1-hd", "input": text, "voice": voice},
        )
    if res.status_code >= 400:
        return _err(f"TTS upstream {res.status_code}", 502)
    import base64

    b64 = base64.b64encode(res.content).decode("ascii")
    return _json({"audioUrl": f"data:audio/mpeg;base64,{b64}"})


async def _eleven_tts(body: dict[str, Any], user: UserCtx) -> Response:
    return _err("ElevenLabs TTS 未配置", 503)


async def _realtime_speech(body: dict[str, Any], user: UserCtx) -> Response:
    return _err("Realtime speech 未配置", 503)


async def _sync_book_catalog(body: dict[str, Any], user: UserCtx) -> Response:
    """Pull BookGraph catalog (+ overview) into book_learning_catalog."""
    _ = user
    from app import bookgraph

    only_book_id = None
    if isinstance(body.get("bookId"), str) and body["bookId"].strip():
        only_book_id = body["bookId"].strip()

    catalog = await bookgraph.fetch_catalog()
    items = list(catalog.get("items") or [])
    if only_book_id:
        items = [it for it in items if str(it.get("id") or "") == only_book_id]

    upserted = 0
    errors: list[str] = []
    for item in items:
        book_id = str(item.get("id") or "").strip()
        title = str(item.get("title") or book_id or "untitled")
        if not book_id:
            continue
        try:
            overview = await bookgraph.fetch_overview(book_id, top_n=24)
            stats = {
                "entity_count": item.get("entity_count"),
                "relation_count": item.get("relation_count"),
                "unit_count": item.get("unit_count"),
                "graph_status": item.get("graph_status"),
            }
            with learn_db() as conn:
                conn.execute(
                    """
                    INSERT INTO book_learning_catalog (
                      bookgraph_book_id, title, author, category, stats,
                      overview_json, status, synced_at, updated_at
                    ) VALUES (
                      %s, %s, %s, %s, %s::jsonb,
                      %s::jsonb, 'ready', now(), now()
                    )
                    ON CONFLICT (bookgraph_book_id) DO UPDATE SET
                      title = EXCLUDED.title,
                      author = EXCLUDED.author,
                      category = EXCLUDED.category,
                      stats = EXCLUDED.stats,
                      overview_json = EXCLUDED.overview_json,
                      status = 'ready',
                      synced_at = now(),
                      updated_at = now()
                    """,
                    (
                        book_id,
                        title,
                        item.get("author"),
                        item.get("category"),
                        json.dumps(stats, ensure_ascii=False),
                        json.dumps(overview or {}, ensure_ascii=False),
                    ),
                )
            upserted += 1
        except HTTPException as exc:
            errors.append(f"{title}: {exc.detail}")
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{title}: {exc}")

    return _json(
        {
            "ok": True,
            "total": len(items),
            "upserted": upserted,
            "errors": errors,
        }
    )


async def _fetch_book_knowledge_pack(body: dict[str, Any], user: UserCtx) -> Response:
    """Compat for FE fetch-book-knowledge-pack (mode: pack | retrieve)."""
    _ = user
    from app import bookgraph

    book_id = (
        body.get("bookId")
        or body.get("book_id")
        or body.get("bookgraph_book_id")
        or ""
    )
    book_id = str(book_id).strip()
    if not book_id:
        return _err("bookId required", 400)

    mode = str(body.get("mode") or "pack").strip().lower()
    max_chars = int(body.get("maxChars") or body.get("max_chars") or 12000)
    try:
        if mode == "retrieve":
            query = str(body.get("query") or "").strip()
            if not query:
                return _err("query required for retrieve mode", 400)
            data = await bookgraph.retrieve_in_book(
                book_id,
                query,
                {
                    "chapter_ids": body.get("chapter_ids") or body.get("chapterIds") or [],
                    "include_code_snippets": body.get("include_code_snippets", True),
                    "include_images": body.get("include_images", True),
                    "images_max": body.get("images_max", 40),
                },
            )
            reserve = bookgraph.format_knowledge_reserve(data, max_chars=min(max_chars, 8000))
            return _json({"ok": True, "mode": "retrieve", "data": data, "reserve": reserve})

        opts = {
            "page": body.get("page") or 1,
            "page_size": body.get("page_size") or 40,
            "focus_entity_ids": body.get("focus_entity_ids")
            or body.get("selected_entity_ids")
            or [],
            "chapter_ids": body.get("chapter_ids")
            or body.get("chapterIds")
            or body.get("selected_chapter_ids")
            or body.get("selectedChapterIds")
            or [],
            "selected_chapter_titles": body.get("selected_chapter_titles")
            or body.get("selectedChapterTitles")
            or [],
            "include_evidence": body.get("include_evidence", True),
            "include_images": body.get("include_images", True),
            "images_max": body.get("images_max", 80),
            "include_code_snippets": body.get("include_code_snippets", True),
        }
        if body.get("max_entities") is not None:
            opts["max_entities"] = body.get("max_entities")
        pack = await bookgraph.fetch_knowledge_pack(book_id, opts)
        reserve = bookgraph.format_knowledge_reserve(pack, max_chars=max_chars)
    except HTTPException as exc:
        return _err(str(exc.detail), status=exc.status_code)

    pack_d = pack if isinstance(pack, dict) else {}
    return _json(
        {
            "ok": True,
            "mode": "pack",
            "pack_version": pack_d.get("pack_version"),
            "stats": pack_d.get("stats"),
            "total_entities": pack_d.get("total_entities"),
            "has_more": pack_d.get("has_more"),
            "reserve": reserve,
            "pack": pack,
        }
    )


async def _book_stub(body: dict[str, Any], user: UserCtx) -> Response:
    return _err("BookGraph bridge 请走独立服务；Edge 已下线", 503)


async def _podcast_stub(body: dict[str, Any], user: UserCtx) -> Response:
    return _err("Podcast 功能无后端实现", 503)


async def _noop_ok(body: dict[str, Any], user: UserCtx) -> Response:
    return _json({"ok": True})


HANDLERS: dict[str, Handler] = {
    "generate-learning-content": _learning_content,
    "generate-ai-insight": _ai_insight,
    "learning-modes-transform": _modes_transform,
    "generate-deep-dive-content": _deep_dive_content,
    "generate-deep-dive-topics": _related_topics_edge,
    "generate-related-topics": _related_topics_edge,
    "chat-tutor": _chat_tutor,
    "generate-learning-journey": _learning_journey,
    "generate-daily-community-topics": _daily_community,
    "get-recommended-topics": _recommend_topics,
    "get-predictive-recommendations": _predictive,
    "trigger-tutorial-assessment": _trigger_assessment,
    "generate-tutorial-assessment": _generate_tutorial_assessment,
    "submit-assessment": _submit_assessment,
    "evaluate-assessment": mastery_bridge.evaluate_assessment,
    "get-capability-map": _capability_map,
    "ingest-learning-event": _ingest_event,
    "aggregate-learner-profile": _aggregate_learner_profile,
    "get-subscription": _get_subscription,
    "set-subscription": _set_subscription,
    "get-user-learning-profile": _user_learning_profile,
    "get-skill-gaps": _skill_gaps,
    "get-prompt-insights": _prompt_insights,
    "generate-path-mental-models": _path_mental_models,
    "generate-mental-model-images": _mental_model_images,
    "generate-presentation-image": _presentation_image,
    "openai-tts": _openai_tts,
    "text-to-speech": _eleven_tts,
    "realtime-speech": _realtime_speech,
    "sync-book-catalog": _sync_book_catalog,
    "fetch-book-knowledge-pack": _fetch_book_knowledge_pack,
    "generate-podcast-transcript": _podcast_stub,
    "create-podcast": _podcast_stub,
    "check-podcast-status": _podcast_stub,
    "update-knowledge-mastery": mastery_bridge.update_knowledge_mastery,
    "update-skill-profile": mastery_bridge.update_skill_profile,
}


async def dispatch(name: str, body: dict[str, Any], user: UserCtx) -> Response:
    handler = HANDLERS.get(name)
    if not handler:
        return _err(f"Unknown function: {name}", 404)
    try:
        return await handler(body, user)
    except HTTPException as exc:
        return _err(str(exc.detail), status=exc.status_code)
    except Exception as exc:
        import logging
        import traceback

        logging.getLogger("edge_bridge").exception(
            "edge function %s failed: %s", name, exc
        )
        traceback.print_exc()
        return _err(str(exc), 500)
