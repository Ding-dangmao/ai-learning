"""BookGraph /api/bridge client for study-api edge handlers."""

from __future__ import annotations

import os
import re
from typing import Any
from uuid import UUID

import httpx
from fastapi import HTTPException

BOOKGRAPH_BASE_URL = (
    os.environ.get("BOOKGRAPH_BASE_URL") or "http://host.docker.internal:8088"
).rstrip("/")
BOOKGRAPH_BRIDGE_KEY = os.environ.get("BOOKGRAPH_BRIDGE_KEY") or ""

SECTION_BUDGET = 4800
CHAPTER_BUDGET = 5600
CODE_BUDGET = 2800
# Keep figure catalog compact — long OCR captions previously ate the whole
# 8k reserve and truncated chapter/section context (esp. English textbooks).
IMAGE_BUDGET = 4200


async def bridge_fetch(
    path: str,
    *,
    method: str = "GET",
    json_body: dict[str, Any] | None = None,
    timeout: float = 120.0,
) -> Any:
    url = f"{BOOKGRAPH_BASE_URL}/api/bridge{path}"
    headers = {"Content-Type": "application/json"}
    if BOOKGRAPH_BRIDGE_KEY:
        headers["X-Bridge-Key"] = BOOKGRAPH_BRIDGE_KEY
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            res = await client.request(method, url, headers=headers, json=json_body)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"BookGraph bridge unreachable ({BOOKGRAPH_BASE_URL}): {exc}",
        ) from exc

    try:
        body = res.json()
    except Exception:
        body = {}
    if res.status_code >= 400:
        detail = (
            body.get("message")
            if isinstance(body, dict)
            else None
        ) or f"bridge error HTTP {res.status_code}"
        raise HTTPException(status_code=res.status_code, detail=str(detail))
    # BookGraph envelope: {code:0, message, data}
    if isinstance(body, dict) and "code" in body:
        if body.get("code") != 0:
            raise HTTPException(
                status_code=502,
                detail=str(body.get("message") or "bridge error"),
            )
        return body.get("data")
    return body


async def fetch_catalog() -> dict[str, Any]:
    data = await bridge_fetch("/catalog")
    if not isinstance(data, dict):
        return {"items": data if isinstance(data, list) else []}
    return data


async def fetch_overview(book_id: str, top_n: int = 24) -> dict[str, Any]:
    data = await bridge_fetch(f"/books/{book_id}/overview?top_n={top_n}")
    return data if isinstance(data, dict) else {}


async def fetch_knowledge_pack(book_id: str, opts: dict[str, Any] | None = None) -> Any:
    payload = {
        "page": 1,
        "page_size": 40,
        "include_evidence": True,
        "evidence_per_entity": 2,
        "units_per_entity": 4,
        "include_code_snippets": True,
        "code_snippets_max": 12,
        "code_snippets_max_chars": 4000,
        "include_images": True,
        "images_max": 80,
        **(opts or {}),
    }
    return await bridge_fetch(
        f"/books/{book_id}/knowledge-pack",
        method="POST",
        json_body=payload,
        timeout=180.0,
    )


async def retrieve_in_book(
    book_id: str,
    query: str,
    opts: dict[str, Any] | None = None,
) -> Any:
    o = opts or {}
    return await bridge_fetch(
        f"/books/{book_id}/retrieve",
        method="POST",
        json_body={
            "query": query,
            "include_graph": True,
            "include_evidence": True,
            "expand_relations": True,
            "max_nodes": 30,
            "include_code_snippets": o.get("include_code_snippets", True),
            "include_images": o.get("include_images", True),
            "images_max": o.get("images_max", 40),
            "chapter_ids": o.get("chapter_ids") or [],
            # Tutorial prompts consume the structured layers only; the extra
            # LLM compose pass costs ~30s and its summary is barely used.
            "compose_with_llm": bool(o.get("compose_with_llm", False)),
        },
        timeout=180.0,
    )


async def fetch_book_image_bytes(book_id: str, block_id: str) -> tuple[bytes, str]:
    """Proxy raw figure bytes from BookGraph public books API."""
    url = f"{BOOKGRAPH_BASE_URL}/api/books/{book_id}/images/{block_id}"
    headers: dict[str, str] = {}
    if BOOKGRAPH_BRIDGE_KEY:
        headers["X-Bridge-Key"] = BOOKGRAPH_BRIDGE_KEY
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            res = await client.get(url, headers=headers)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"BookGraph image unreachable: {exc}",
        ) from exc
    if res.status_code >= 400:
        raise HTTPException(status_code=res.status_code, detail="image not found")
    ctype = res.headers.get("content-type") or "application/octet-stream"
    return res.content, ctype


def tutorial_image_url(book_id: str, block_id: str) -> str:
    """Browser-reachable URL via study-api BFF (auth cookie/token)."""
    return f"/study-api/bookgraph/books/{book_id}/images/{block_id}"


async def search_images_by_meaning(
    query: str,
    *,
    book_ids: list[str] | None = None,
    context: list[str] | None = None,
    limit: int = 4,
    split_query: bool = True,
    timeout: float = 45.0,
) -> dict[str, Any]:
    """Call BookGraph 词义搜图 (POST /api/search/images). Soft-fails to empty."""
    q = (query or "").strip()
    if not q:
        return {"query": q, "items": [], "total": 0, "queries_used": [], "modes": []}

    url = f"{BOOKGRAPH_BASE_URL}/api/search/images"
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if BOOKGRAPH_BRIDGE_KEY:
        headers["X-Bridge-Key"] = BOOKGRAPH_BRIDGE_KEY
    payload: dict[str, Any] = {
        "query": q[:1000],
        "limit": max(1, min(int(limit), 12)),
        "split_query": bool(split_query),
        "book_ids": [str(b) for b in (book_ids or []) if str(b).strip()],
        "context": [str(c).strip() for c in (context or []) if str(c).strip()][:12],
    }
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            res = await client.post(url, headers=headers, json=payload)
        body = res.json() if res.content else {}
    except Exception:
        return {"query": q, "items": [], "total": 0, "queries_used": [], "modes": []}

    if not isinstance(body, dict):
        return {"query": q, "items": [], "total": 0, "queries_used": [], "modes": []}
    if body.get("code") not in (0, None) and "data" not in body:
        return {"query": q, "items": [], "total": 0, "queries_used": [], "modes": []}
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    if not isinstance(data, dict):
        return {"query": q, "items": [], "total": 0, "queries_used": [], "modes": []}
    items = data.get("items") if isinstance(data.get("items"), list) else []
    return {
        "query": str(data.get("query") or q),
        "items": items,
        "total": int(data.get("total") or len(items)),
        "queries_used": list(data.get("queries_used") or []),
        "modes": list(data.get("modes") or []),
    }


def _selection_fig_clear(raw: dict[str, Any], vision: dict[str, Any]) -> bool:
    """Require usable vision meaning — blurry/OCR-only figures stay out."""
    if raw.get("vision_skipped") or vision.get("skipped"):
        return False
    teach = str(
        raw.get("teaching_point")
        or raw.get("vision_teaching_point")
        or vision.get("teaching_point")
        or ""
    ).strip()
    summary = str(
        raw.get("vision_summary") or vision.get("summary") or ""
    ).strip()
    obj = str(
        raw.get("object_identity")
        or raw.get("vision_object_identity")
        or vision.get("object_identity")
        or ""
    ).strip()
    if teach and len(teach) >= 8:
        return True
    return bool(summary and len(summary) >= 12 and obj and len(obj) >= 2)


def _selection_fig_title(raw: dict[str, Any], vision: dict[str, Any]) -> str:
    obj = re.sub(
        r"\s+",
        " ",
        str(
            raw.get("object_identity")
            or raw.get("vision_object_identity")
            or vision.get("object_identity")
            or ""
        ).strip(),
    )
    fig_title = re.sub(
        r"\s+", " ", str(raw.get("figure_title") or "").strip()
    )
    caption = re.sub(
        r"\s+", " ", str(raw.get("caption") or "").strip()
    )
    if _COVER_HINT_RE.search(fig_title) or _COVER_HINT_RE.search(caption):
        return ""

    def _bad(t: str) -> bool:
        if not t:
            return True
        if re.match(r"^p\d+_f\d+", t, re.I) or t.endswith("_image"):
            return True
        if _GENERIC_CAPTION_RE.match(t):
            return True
        return False

    def _compact_fig_label(t: str) -> str:
        """Keep '图4-7 …' short; drop trailing OCR walls."""
        m = _FIG_NUM_RE.search(t)
        if not m:
            return t[:48]
        start = m.start()
        chunk = t[start : start + 48]
        for sep in ("。", "；", ";", "，", ",", "：", ":"):
            i = chunk.find(sep)
            if 4 <= i <= 36:
                chunk = chunk[:i]
                break
        # "图4-11可以看出…" → keep number (+ short title if any)
        chunk = re.sub(
            r"(可以看出|可知|可见|所示|<\/?[a-zA-Z][^>]*>).*$",
            "",
            chunk,
        ).strip()
        label = chunk[:40].strip(" -–—_|")
        return label if len(label) >= 3 else m.group(0)

    # Prefer numbered figure titles, then compact object identity.
    for cand in (fig_title, caption, obj):
        if cand and _FIG_NUM_RE.search(cand) and not _bad(cand):
            return _compact_fig_label(cand)
    if obj and not _bad(obj):
        return obj[:40]
    for cand in (fig_title, caption):
        if cand and not _bad(cand) and len(cand) <= 48:
            return cand[:40]
    if obj:
        return obj[:40]
    return ""


def _token_overlap(a: str, b: str) -> float:
    """Rough CJK/ASCII token overlap in [0,1]."""
    def toks(s: str) -> set[str]:
        s = (s or "").lower()
        out: set[str] = set()
        for m in re.finditer(r"[a-z0-9_]{2,}|[\u4e00-\u9fff]{2,}", s):
            out.add(m.group(0))
        # also sliding bigrams for short CJK
        hans = "".join(re.findall(r"[\u4e00-\u9fff]", s))
        for i in range(len(hans) - 1):
            out.add(hans[i : i + 2])
        return out

    ta, tb = toks(a), toks(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / float(max(1, min(len(ta), len(tb))))


def select_figures_for_insight(
    items: list[dict[str, Any]],
    *,
    query: str,
    context: str = "",
    max_n: int = 2,
) -> list[dict[str, str]]:
    """宁缺勿滥: keep only figures that clear meaning + context gates."""
    q = (query or "").strip()
    ctx = f"{q}\n{context or ''}".strip()
    scored: list[tuple[float, dict[str, str]]] = []
    raw_scores: list[float] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        if raw.get("discarded") in (True, "true", "True", "1", 1):
            continue
        if raw.get("available") in (False, "false", "False", "0", 0):
            continue
        book_id = str(raw.get("book_id") or "").strip()
        block_id = str(raw.get("block_id") or raw.get("id") or "").strip()
        if not book_id or not block_id or not _UUID_RE.fullmatch(block_id):
            continue
        vision = raw.get("vision") if isinstance(raw.get("vision"), dict) else {}
        if not _selection_fig_clear(raw, vision):
            continue
        title = _selection_fig_title(raw, vision)
        if not title:
            continue
        summary = str(
            raw.get("vision_summary") or vision.get("summary") or ""
        ).strip()
        teach = str(
            raw.get("teaching_point")
            or raw.get("vision_teaching_point")
            or vision.get("teaching_point")
            or ""
        ).strip()
        obj = str(
            raw.get("object_identity")
            or raw.get("vision_object_identity")
            or vision.get("object_identity")
            or ""
        ).strip()
        # Hard gate on the search query itself (追问时 q=最新问题，不能被旧划词带偏).
        meaning = " ".join([title, obj, summary, teach])
        q_overlap = _token_overlap(q, meaning)
        ctx_overlap = _token_overlap(ctx, meaning) if ctx else 0.0
        if q_overlap < 0.12:
            continue
        overlap = max(q_overlap, 0.65 * ctx_overlap)
        try:
            base = float(raw.get("score") or 0.0)
        except (TypeError, ValueError):
            base = 0.0
        raw_scores.append(base)
        # Prefer high retrieval score + strong query overlap.
        combined = base * (0.55 + 1.1 * q_overlap + 0.25 * ctx_overlap)
        page = raw.get("page_number")
        # Soft suitability: if vision declares contexts, require a hit;
        # otherwise rely on token overlap (full-library search has no chapter pack).
        contexts = list(
            raw.get("suitable_contexts") or vision.get("suitable_contexts") or []
        )
        if contexts:
            soft = {
                "block_id": block_id,
                "caption": title,
                "figure_title": title,
                "object_identity": obj,
                "teaching_point": teach,
                "vision_summary": summary,
                "suitable_contexts": contexts
                if isinstance(contexts, list)
                else [str(contexts)],
                "page": str(page) if page is not None else "",
                "usable": "1",
            }
            # Pipe-join for figure_context_applicable's splitter.
            if isinstance(soft["suitable_contexts"], list):
                soft["suitable_contexts"] = "|".join(
                    str(c) for c in soft["suitable_contexts"] if c
                )
            if not figure_context_applicable(soft, q, anchor=context or None):
                # Still allow strong overlap (>=0.28) even if declared context misses.
                if overlap < 0.28:
                    continue
        row = {
            "book_id": book_id,
            "block_id": block_id,
            "title": title,
            "summary": summary[:220],
            "teaching_point": teach[:180],
            "object_identity": obj[:100],
            "page": str(page) if page is not None else "",
            "url": tutorial_image_url(book_id, block_id),
            "score": f"{combined:.5f}",
            "overlap": f"{overlap:.3f}",
        }
        scored.append((combined, row))

    if not scored:
        return []
    scored.sort(key=lambda x: x[0], reverse=True)
    top = scored[0][0]
    # Relative floor: drop weak runners-up (宁缺勿滥).
    kept = [row for sc, row in scored if sc >= top * 0.72 and sc > 0]
    return kept[: max(1, min(int(max_n), 2))]


def format_selection_figures_for_prompt(
    items: list[dict[str, Any]],
    *,
    query: str = "",
    context: str = "",
    max_n: int = 2,
    for_followup: bool = False,
) -> tuple[str, list[dict[str, str]]]:
    """Build LLM figure notes — at most max_n, only after strict gates."""
    rows = select_figures_for_insight(
        items, query=query, context=context, max_n=max_n
    )
    if not rows:
        return "", []
    lines: list[str] = []
    for i, row in enumerate(rows, 1):
        bits = [f"[{i}] {row['title']}"]
        if row["page"]:
            bits.append(f"p.{row['page']}")
        if row["object_identity"]:
            bits.append(f"对象: {row['object_identity']}")
        if row["summary"]:
            bits.append(f"图意: {row['summary']}")
        if row["teaching_point"]:
            bits.append(f"教学点: {row['teaching_point']}")
        bits.append(f"embed: ![{row['title']}]({row['url']})")
        lines.append(" | ".join(bits))
    focus = "the student's latest ask" if for_followup else "the selected passage / ask"
    block = (
        f"Candidate textbook figures for {focus} (full-library semantic search). "
        "Integrate at most ONE into your answer with the exact markdown from `embed:` "
        "when it helps understanding. You may use a figure from another book if it "
        "matches the ask. Never invent URLs. Skip all figures if none fit well.\n"
        + "\n".join(lines)
    )
    return block, rows


def sanitize_selection_figure_embeds(
    insight: str,
    rows: list[dict[str, str]],
    *,
    max_n: int = 1,
    soft_append: bool = False,
    min_overlap: float = 0.28,
) -> str:
    """Keep only allowlisted embeds; optionally soft-append one strong match."""
    text = insight or ""
    allowed = {r["url"] for r in rows if r.get("url")}
    used: list[str] = []

    def _repl(m: re.Match[str]) -> str:
        alt, url = m.group(1), m.group(2).strip()
        if url not in allowed:
            return ""  # drop invented / off-list figures
        if url in used or len(used) >= max_n:
            return ""
        used.append(url)
        # Short clean alt for layout / aspect.
        clean_alt = re.sub(r"\s+", " ", (alt or "").strip())[:72] or "教材插图"
        return f"![{clean_alt}]({url})"

    cleaned = _MD_IMG_RE.sub(_repl, text)
    # Collapse leftover blank lines from removals.
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    # Drop empty "相关教材插图" headings left after stripping.
    cleaned = re.sub(
        r"(?m)^#{1,3}\s*相关教材插图\s*$(\n+)?(?=#{1,3}\s|\Z)",
        "",
        cleaned,
    ).strip()

    # Follow-up: if model skipped a clearly matching figure, attach one.
    if soft_append and not used and rows:
        ranked: list[tuple[float, dict[str, str]]] = []
        for r in rows:
            try:
                ov = float(r.get("overlap") or 0.0)
            except (TypeError, ValueError):
                ov = 0.0
            if ov >= min_overlap and r.get("url"):
                ranked.append((ov, r))
        if ranked:
            ranked.sort(key=lambda x: x[0], reverse=True)
            best = ranked[0][1]
            caption = best.get("title") or "教材插图"
            cleaned = (
                cleaned
                + f"\n\n![{caption}]({best['url']})\n"
            ).strip()

    return cleaned + ("\n" if cleaned else "")


# Back-compat alias (old call sites); do not force-append.
def append_figure_embeds(
    insight: str,
    rows: list[dict[str, str]],
    *,
    max_n: int = 1,
) -> str:
    return sanitize_selection_figure_embeds(insight, rows, max_n=max_n)


_MD_IMG_RE = re.compile(r"!\[([^\]]*)\]\(([^)]*)\)")
_FIG_NUM_RE = re.compile(
    r"(?:图|Figure|Fig\.?)\s*(\d+\s*[-–—.．]\s*\d+|\d+)",
    re.I,
)
_UUID_RE = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    re.I,
)


def _safe_md_image_alt(text: str, *, limit: int = 80) -> str:
    """Alt must not contain ] or newlines or else ![alt](url) parsing breaks."""
    s = re.sub(r"\s+", " ", (text or "").strip())
    # Drop footnote / latex debris like $^{[6]}$ that injects ']'.
    s = re.sub(r"\$[^$]*\$", "", s)
    s = s.replace("]", "").replace("[", "").replace("(", "（").replace(")", "）")
    s = re.sub(r"\s+", " ", s).strip() or "教材插图"
    return s[:limit]


_GENERIC_CAPTION_RE = re.compile(r"^(教材插图|插图\d*|figure|image|示意图)$", re.I)
_COVER_HINT_RE = re.compile(
    r"出版社|出版集团|实战案例|实战技巧|轻松掌握|盈利能力|POSTS\s*&?\s*TELECOM",
    re.I,
)


def normalize_figures(
    images: list[Any] | None,
    *,
    book_id: str,
) -> list[dict[str, str]]:
    """Normalize pack images into caption/url pairs for prompt + repair."""
    out: list[dict[str, str]] = []
    if not book_id or not isinstance(images, list):
        return out
    for img in images:
        if not isinstance(img, dict):
            continue
        block_id = str(img.get("block_id") or img.get("id") or "").strip()
        if not block_id or not _UUID_RE.fullmatch(block_id):
            continue
        caption = str(img.get("caption") or "").strip()
        if not caption:
            content = str(img.get("content") or "").strip()
            caption = content if content and not content.startswith("[图片]") else "教材插图"
        # Markdown alt text cannot span lines or embeds break rendering.
        caption = re.sub(r"\s+", " ", caption).strip()
        fig_title = re.sub(r"\s+", " ", str(img.get("figure_title") or "").strip())
        page_raw = img.get("page_number")
        page = str(page_raw) if page_raw is not None else ""
        url = tutorial_image_url(book_id, block_id)
        vision = img.get("vision") if isinstance(img.get("vision"), dict) else {}
        if img.get("vision_skipped") or (vision or {}).get("skipped"):
            continue
        vision_summary = str(
            img.get("vision_summary") or (vision or {}).get("summary") or ""
        ).strip()
        teaching = str(
            img.get("teaching_point") or (vision or {}).get("teaching_point") or ""
        ).strip()
        obj_id = str(
            img.get("object_identity") or (vision or {}).get("object_identity") or ""
        ).strip()
        # Prefer readable titles over raw DocLayout filenames like p0013_f01_image.
        if (
            not caption
            or re.match(r"^p\d+_f\d+", caption, re.I)
            or caption.endswith("_image")
        ) and (fig_title or obj_id):
            caption = fig_title or obj_id
        fig_num = _resolve_fig_num(caption, fig_title, obj_id)
        # Unparsed or unclear: do not expose to tutorial prompts / repair.
        clear = (teaching and len(teaching) >= 8) or (
            vision_summary and len(vision_summary) >= 12 and obj_id and len(obj_id) >= 2
        )
        if not clear:
            continue
        conf_raw = img.get("vision_confidence")
        if conf_raw is None and vision:
            conf_raw = vision.get("confidence")
        try:
            if conf_raw is not None and float(conf_raw) < 0.35:
                continue
        except (TypeError, ValueError):
            pass
        suitable_raw = img.get("suitable_contexts")
        if not isinstance(suitable_raw, list) and vision:
            suitable_raw = vision.get("suitable_contexts")
        suitable_list = [
            str(x).strip()
            for x in (suitable_raw if isinstance(suitable_raw, list) else [])
            if str(x).strip()
        ][:12]
        placement = str(
            img.get("placement_hint")
            or (vision or {}).get("placement_hint")
            or ""
        ).strip()[:40]
        keywords_raw = img.get("vision_keywords") or img.get("keywords")
        if not isinstance(keywords_raw, list) and vision:
            keywords_raw = vision.get("keywords")
        keywords_list = [
            str(x).strip()
            for x in (keywords_raw if isinstance(keywords_raw, list) else [])
            if str(x).strip()
        ][:12]
        row = {
            "block_id": block_id,
            "caption": caption,
            "url": url,
            "page": page,
            "fig_num": fig_num,
            "vision_summary": vision_summary,
            "teaching_point": teaching,
            "object_identity": obj_id,
            # Pipe-joined for prompt + lexical suitability checks
            "suitable_contexts": " | ".join(suitable_list),
            "placement_hint": placement,
            "keywords": " | ".join(keywords_list),
        }
        row["embed"] = f"![{_safe_md_image_alt(_figure_alt_text(row))}]({url})"
        row["usable"] = "1" if _figure_is_usable(row) else "0"
        if row["usable"] != "1":
            continue
        out.append(row)
    return out


def _fig_num(text: str) -> str | None:
    m = _FIG_NUM_RE.search(text or "")
    if not m:
        return None
    raw = re.sub(r"\s+", "", m.group(1))
    return raw.replace("–", "-").replace("—", "-").replace("．", ".")


_FIG_TITLE_CAPTION_RE = re.compile(
    r"^(?:图|Figure|Fig\.?)\s*\d+\s*[-–—.．]\s*\d+\b",
    re.I,
)


def _caption_is_figure_title(caption: str) -> bool:
    """True when caption itself is '图 2-6 …', not surrounding body prose."""
    return bool(_FIG_TITLE_CAPTION_RE.match((caption or "").strip()))


def _resolve_fig_num(caption: str, fig_title: str = "", obj_id: str = "") -> str:
    """Prefer title-style numbers; prose captions often cite a *neighbor* figure."""
    cap = (caption or "").strip()
    if _caption_is_figure_title(cap):
        return _fig_num(cap) or _fig_num(fig_title) or _fig_num(obj_id) or ""
    # OCR often puts the real label in object_identity / figure_title.
    return _fig_num(obj_id) or _fig_num(fig_title) or _fig_num(cap) or ""


def _figure_display_base(fig: dict[str, str]) -> str:
    """Human alt/body label: trust real figure titles over polluted vision obj_id."""
    cap = (fig.get("caption") or "").strip()
    obj = (fig.get("object_identity") or "").strip()
    if _caption_is_figure_title(cap):
        rest = _FIG_TITLE_CAPTION_RE.sub("", cap).strip(" ：:-—–")
        return rest or obj or cap
    # Short vision title wins over long prose OCR caption.
    if obj and len(obj) <= 48 and not obj.startswith("-"):
        return obj
    if cap and len(cap) <= 48:
        return cap
    return obj or cap or "教材插图"


_ALT_SENT_SPLIT_RE = re.compile(r"[。！？!?；;]")
_ALT_LEAD_NUM_RE = re.compile(
    r"^\s*(?:图|Figure|Fig\.?)\s*\d+\s*[-–—.．]\s*\d+\s*[:：、.,]?\s*", re.I
)
# A bare figure label left floating after dedupe ("图 8.5").
# A bare figure label left floating after dedupe ("图 8.5", "图").
_ALT_LABEL_SEG_RE = re.compile(
    r"^(?:(?:图|Figure|Fig\.?)\s*[\d.\-–—]*|[\d.\-–—]+)$", re.I
)
# Caption that is really body prose wrapped around the figure.
_ALT_PROSE_RE = re.compile(
    r"所示|如图|见图|我们|需要|可以|这一|其中|因此|所以|但是|以及|根据|研究|首先|其次"
)
# OCR glues a title to the body prose and repeats it: "记忆形成的认知过程记忆形成的认知过程所示，…"
_ALT_REPEAT_RE = re.compile(r"^(.{3,40}?)\1+")
# A caption fragment that starts mid-sentence is worse than the vision object label.
_ALT_DANGLING_RE = re.compile(r"^(?:个|是|如图|见|所示|对于|可以|其中|这|该|以及|再|而|则|即)")


def _alt_char_budget(text: str) -> int:
    """CJK titles read fine at ~28 chars; Latin titles need more room."""
    cjk = len(re.findall(r"[\u4e00-\u9fff]", text or ""))
    total = len(re.sub(r"\s+", "", text or ""))
    return 28 if total <= 0 or cjk / total >= 0.4 else 64


def _dedupe_alt_segments(text: str) -> str:
    parts = [p for p in re.split(r"\s+", text or "") if p]
    kept: list[str] = []
    seen: list[str] = []
    for part in parts:
        key = part.strip(" ，,、：:.")
        if not key or _ALT_LABEL_SEG_RE.match(key):
            continue
        if any(key == s or key in s for s in seen):
            continue
        seen.append(key)
        kept.append(part)
    return " ".join(kept).strip()


def _clean_alt_base(text: str) -> str:
    """Turn a polluted OCR caption into a short, single-phrase image alt.

    Handles the three observed failure modes: a repeated title ("A A"), body
    prose glued onto the caption ("…所示，根据…研究，…"), and an over-long
    caption used verbatim as alt.
    """
    t = re.sub(r"\s+", " ", (text or "")).strip(" ：:-—–·、")
    if not t:
        return ""
    t = _ALT_LEAD_NUM_RE.sub("", t).strip(" ：:-—–·、")
    for _ in range(3):
        m = _ALT_REPEAT_RE.match(t)
        if not m:
            break
        t = (m.group(1) + t[m.end() :]).strip() or m.group(1)
    t = _dedupe_alt_segments(t)
    head = _ALT_SENT_SPLIT_RE.split(t)[0].strip(" ，,、：:")
    if head:
        t = head
    t = re.sub(r"[，,]?\s*(?:如|见)?(?:图|Figure|Fig\.?)\s*[\d.]+\s*(?:所示|展示|给出).*$", "", t)
    t = re.sub(r"[，,]?\s*所示.*$", "", t)
    t = re.sub(r"[，,]\s*(?:根据|研究|人类|我们|可以|这一|其中|如图).*$", "", t)
    t = re.sub(r",\s*(?:as|which|and the|we|the figure).*$", "", t, flags=re.I)
    # Never end on an unbalanced opening bracket from a truncated parenthetical.
    t = re.sub(r"[（(][^（）()]*$", "", t)
    t = t.strip(" ，,、：:。")
    limit = _alt_char_budget(t)
    if len(t) > limit:
        cut = t[:limit]
        for sep in ("，", "、", "：", ":", ",", " "):
            i = cut.rfind(sep)
            if i >= 8:
                cut = cut[:i]
                break
        t = cut
    # Truncation can re-open a parenthesis; drop the dangling part last.
    t = re.sub(r"[（(][^（）()]*$", "", t)
    return t.strip(" ，,、：:。")


def _figure_alt_text(fig: dict[str, str]) -> str:
    num = (fig.get("fig_num") or "").strip()
    raw_base = _figure_display_base(fig)
    base = _clean_alt_base(raw_base)
    obj = _clean_alt_base(fig.get("object_identity") or "")
    obj_ok = bool(obj) and 2 <= len(obj) <= 40 and not _ALT_DANGLING_RE.match(obj)
    # OCR captions are often body prose or a mid-sentence fragment; the vision
    # object label makes a cleaner alt than "个功能是学习笔记" / "如图所示…".
    if obj_ok and (
        not base
        or _ALT_DANGLING_RE.match(base)
        or _ALT_PROSE_RE.search(raw_base or "")
    ):
        base = obj
    # Avoid "图2-5 源码…（图2-5）" duplication.
    if num:
        base = re.sub(
            rf"（?\s*图\s*{re.escape(num)}\s*）?",
            "",
            base,
        ).strip(" ：:-—–") or base
        return f"图{num} {base}".strip()
    return base or "教材插图"


def _figure_is_usable(fig: dict[str, str]) -> bool:
    """Exclude cover/promo only. Mid-book scans (even untitled) stay usable."""
    caption = (fig.get("caption") or "").strip()
    page = (fig.get("page") or "").strip()
    if page in {"1", "0"}:
        return False
    if _COVER_HINT_RE.search(caption):
        return False
    return True


# Minimum score to accept a figure as "relevant to this context".
# Period-only / page-range heuristics must not clear this bar alone.
FIGURE_RELEVANCE_FLOOR = 45

# Distinctive topic islands — query in A + figure in B (A≠B) ⇒ hard mismatch.
_TOPIC_ISLANDS: tuple[frozenset[str], ...] = (
    frozenset({"编译", "链接", "预处理", "汇编", "目标文件", "可执行文件", "linker", "compiler", "交叉编译"}),
    # 解释器/脚本/浏览器同一教学簇，禁止互斥硬冲突。
    frozenset({
        "解释器", "逐行", "解释执行", "interpreter", "即时翻译",
        "浏览器", "html", "javascript", "脚本语言", "gui", "网页",
    }),
    frozenset({"蓝牙", "bluetooth", "osi", "协议栈", "wap", "tcp/ip"}),
    frozenset({"光流", "立体视觉", "深度估计", "双目", "stereo", "opticalflow"}),
    frozenset({"错觉", "亮度恒常", "同时对比", "illusion", "constancy"}),
    frozenset({"均线", "k线", "筹码", "macd", "布林"}),
    frozenset({"中断", "isr", "寄存器", "gpio", "dma"}),
    frozenset({"标记清除", "标记和清除", "mark-sweep", "无压缩"}),
    frozenset({"分代", "新生代", "老年代", "generational", "分代回收"}),
    frozenset({"复制算法", "半区", "semispace", "复制垃圾"}),
    frozenset({"jvm", "字节码", "jit", "aot", "wat", "类加载器", "执行引擎"}),
)


def _split_pipe_fields(value: str | None) -> list[str]:
    if not value:
        return []
    return [p.strip() for p in str(value).split("|") if p.strip()]


def _figure_meaning_blob(fig: dict[str, str]) -> str:
    return " ".join(
        [
            fig.get("caption") or "",
            fig.get("object_identity") or "",
            fig.get("teaching_point") or "",
            fig.get("vision_summary") or "",
            fig.get("suitable_contexts") or "",
            fig.get("keywords") or "",
        ]
    )


def _vision_agrees_with_caption(fig: dict[str, str]) -> bool:
    """False when VLM obj/teach/summary belong to a different topic island than caption."""
    cap = (fig.get("caption") or "").strip()
    if not _caption_is_figure_title(cap):
        return True
    vision_side = " ".join(
        [
            fig.get("object_identity") or "",
            fig.get("teaching_point") or "",
            fig.get("vision_summary") or "",
        ]
    )
    cap_hits = _island_hits(cap)
    v_hits = _island_hits(vision_side)
    if cap_hits and v_hits and cap_hits.isdisjoint(v_hits):
        return False
    return True


def _figure_depiction_blob(fig: dict[str, str]) -> str:
    """What the image *shows* — parsed vision fields are primary, with caption guard.

    Vision annotate already produced object_identity / teaching_point / summary.
    When those conflict with a real textbook caption (图 X-Y …), trust the caption
    and drop the swapped labels so we don't match 编译文 to an HTML figure.
    """
    cap = (fig.get("caption") or "").strip()
    obj = (fig.get("object_identity") or "").strip()
    teach = (fig.get("teaching_point") or "").strip()
    vision = (fig.get("vision_summary") or "").strip()
    keys = (fig.get("keywords") or "").strip()
    if _caption_is_figure_title(cap) and not _vision_agrees_with_caption(fig):
        return f"{cap} {keys}".strip()
    if _caption_is_figure_title(cap):
        return f"{cap} {obj} {teach} {vision} {keys}".strip()
    # OCR prose caption: parsed vision is the real depiction.
    return f"{obj} {teach} {vision} {cap[:120]} {keys}".strip()


def _figure_primary_blob(fig: dict[str, str]) -> str:
    """Island/topic identity from depiction (not coarse suitable_contexts tags)."""
    return _figure_depiction_blob(fig)


def _island_hits(text: str) -> set[int]:
    raw = (text or "").lower()
    hits: set[int] = set()
    for i, island in enumerate(_TOPIC_ISLANDS):
        for m in island:
            if m.lower() in raw:
                hits.add(i)
                break
    return hits


def _prose_figure_claim(query: str) -> str:
    """Extract '下图展示了X' / '如图所示的X' style claim for figure verification."""
    q = query or ""
    m = re.search(
        r"(?:下图|上图|左图|右图|本图|该图|如下图|下面这张图|如图(?:所示)?).{0,12}"
        r"(?:展示|显示|给出|说明|描绘|呈现|示意)了?\s*([^\n。；;]{4,56})",
        q,
    )
    if m:
        return (m.group(1) or "").strip()
    m2 = re.search(r"如图所示的\s*([^\n。；;，,]{4,56})", q)
    return (m2.group(1) if m2 else "").strip()


def figure_topic_conflict(
    fig: dict[str, str],
    query: str,
    *,
    anchor: str | None = None,
) -> bool:
    """True when prose/step topic and figure meaning belong to different islands."""
    primary = _figure_primary_blob(fig)
    meaning = _figure_meaning_blob(fig)
    # Scrub this figure's own caption/alt out of the query — otherwise a wrong
    # embed pollutes the prose side and hides island mismatch.
    q = f"{anchor or ''}\n{query or ''}"
    for piece in (
        fig.get("caption") or "",
        fig.get("object_identity") or "",
        fig.get("teaching_point") or "",
        _figure_display_base(fig),
        fig.get("fig_num") or "",
    ):
        p = (piece or "").strip()
        if len(p) >= 2:
            q = q.replace(p, " ")
    num_f = (fig.get("fig_num") or _fig_num(fig.get("caption") or "") or "").strip()
    if num_f:
        q = re.sub(
            rf"(?:图|Figure|Fig\.?)\s*{re.escape(num_f)}",
            " ",
            q,
            flags=re.I,
        )
    q = re.sub(r"\s+", " ", q).strip()

    q_hits = _island_hits(q)
    f_hits = _island_hits(primary) or _island_hits(meaning)
    if q_hits and f_hits and q_hits.isdisjoint(f_hits):
        return True

    claim = _prose_figure_claim(f"{anchor or ''}\n{query or ''}")
    if len(claim) >= 4:
        c_hits = _island_hits(claim)
        if c_hits and f_hits and c_hits.isdisjoint(f_hits):
            return True
        # Prefer fragment/content match — _token_set often yields long CJK
        # phrases that miss near-synonyms (编译器的工作流程 vs 编译器工作流程示意图).
        if _prose_matches_figure_content(claim, fig):
            return False
        claim_toks = _token_set(claim)
        mean_toks = _token_set(primary) or _token_set(meaning)
        mean_l = (primary or meaning).lower()
        if claim_toks and mean_toks and len(claim_toks & mean_toks) == 0:
            frag_hit = any(
                frag in mean_l or frag in (primary or meaning)
                for frag in re.findall(r"[\u4e00-\u9fff]{3,6}", claim)
            )
            if len(claim_toks) >= 2 and not frag_hit:
                return True
    return False


def _depiction_fit(query: str, fig: dict[str, str]) -> int:
    """How well local prose matches parsed depiction (teach/vision/obj/caption)."""
    blob = (query or "").strip()
    if len(blob) < 4 or not fig:
        return 0
    teach = (fig.get("teaching_point") or "").strip()
    vision = (fig.get("vision_summary") or "").strip()
    obj = (fig.get("object_identity") or "").strip()
    # If vision disagrees with caption, do not use polluted fields for fit.
    if _caption_is_figure_title(fig.get("caption") or "") and not _vision_agrees_with_caption(fig):
        teach, vision, obj = "", "", ""
    dep = _figure_depiction_blob(fig)
    if not dep:
        return 0
    fit = 0
    dep_l = dep.lower()
    teach_l = teach.lower()
    vision_l = vision.lower()
    obj_l = obj.lower()
    # Prefer longer fragments; teaching_point / vision_summary are strongest.
    chars = re.findall(r"[\u4e00-\u9fff]", blob)
    seen: set[str] = set()
    for n in (8, 6, 5, 4):
        if len(chars) < n:
            continue
        for i in range(0, len(chars) - n + 1):
            frag = "".join(chars[i : i + n])
            if frag in seen:
                continue
            seen.add(frag)
            if teach and frag in teach_l:
                fit += 10
            elif vision and frag in vision_l:
                fit += 8
            elif obj and frag in obj_l:
                fit += 6
            elif frag in dep_l:
                fit += 3
    # Latin tokens (HTML, JavaScript, LAN, WAN, OSI…)
    for tok in re.findall(r"[A-Za-z]{2,}|\d+", blob):
        tl = tok.lower()
        if len(tl) < 2:
            continue
        if teach and tl in teach_l:
            fit += 8
        elif vision and tl in vision_l:
            fit += 6
        elif obj and tl in obj_l:
            fit += 5
        elif tl in dep_l:
            fit += 3
    fit += 2 * len(_token_set(blob) & _token_set(dep))
    return fit


def _prose_matches_figure_content(query: str, fig: dict[str, str]) -> bool:
    """True when local prose clearly talks about what the parsed figure depicts."""
    return _depiction_fit(query, fig) >= 10


def figure_context_applicable(
    fig: dict[str, str],
    query: str,
    *,
    anchor: str | None = None,
) -> bool:
    """Hard gate: when vision declares suitable_contexts, context must match.

    Explicit 图X-Y citations still pass (author intentionally named the figure).
    Figures without suitable_contexts fall through to score-based ranking.
    Content overlap with caption/object also passes — suitable_contexts are often
    coarse course tags that miss concrete 下图 claims (编译器/预处理 etc.).
    """
    if not _figure_is_usable(fig):
        return False
    q = f"{anchor or ''}\n{query or ''}"
    num_f = fig.get("fig_num") or _fig_num(fig.get("caption") or "") or ""
    cited = set(_extract_cited_fig_nums(q))
    if num_f and num_f in cited:
        return True

    if _prose_matches_figure_content(q, fig):
        return True

    contexts = _split_pipe_fields(fig.get("suitable_contexts"))
    if not contexts:
        # No declared suitability → allow score floor to decide (legacy figures).
        return True

    blob = q
    # Also match against teach/object already known to belong to this step text.
    for ctx in contexts:
        if len(ctx) < 2:
            continue
        if ctx in blob:
            return True
        # Token overlap for short phrases
        ctx_toks = _token_set(ctx)
        q_toks = _token_set(blob)
        if ctx_toks and len(ctx_toks & q_toks) >= max(1, (len(ctx_toks) + 1) // 2):
            return True
        # Sliding CJK window (4–6) into context phrase
        chars = re.findall(r"[\u4e00-\u9fff]", blob)
        for n in (6, 5, 4):
            if len(chars) < n or len(ctx) < n:
                continue
            for i in range(0, len(chars) - n + 1):
                frag = "".join(chars[i : i + n])
                if frag and frag in ctx:
                    return True
    return False


def figure_embed_quota(
    n_figures: int,
    *,
    content_length: str | None = None,
    learning_approach: str | None = None,
    chapter_count: int = 1,
) -> tuple[int, int]:
    """
    Soft target (aim_min, max) for prompt guidance.
    Prefer more distinct figures for multi-chapter / visual lessons.
    Repair must NOT force-fill to aim_min with weak matches.
    """
    n = max(0, int(n_figures or 0))
    if n <= 0:
        return 0, 0
    length = (content_length or "").lower()
    approach = (learning_approach or "").lower()
    wants_visual = "visual" in approach
    multi = max(1, int(chapter_count or 1)) >= 2
    if length in {"comprehensive", "detailed", "in-depth", "thorough"}:
        aim, n_max = (5, 10) if wants_visual else (4, 8)
    elif length in {"concise", "brief", "short"}:
        # Still allow multiple meaning-matched figures; length boost happens upstream.
        aim, n_max = (3, 6) if wants_visual else (2, 5)
    else:
        aim, n_max = (4, 8) if wants_visual else (3, 6)
    if multi:
        aim += 1
        n_max += 2
    # Rich catalog → encourage broader coverage of structures/objects.
    if n >= 8:
        aim = max(aim, 3)
        n_max = max(n_max, 6)
    if n >= 16:
        aim = max(aim, 4)
        n_max = max(n_max, 8)
    n_max = max(1, min(n_max, n))
    aim = max(0, min(aim, n_max))
    return aim, n_max


def _usable_figures(figures: list[dict[str, str]]) -> list[dict[str, str]]:
    usable = [f for f in figures if f.get("usable") != "0" and _figure_is_usable(f)]
    return usable or [f for f in figures if _figure_is_usable(f)] or figures


def figures_relevant_to_step(
    figures: list[dict[str, str]] | None,
    *,
    focus_query: str | None = None,
    title: str | None = None,
    description: str | None = None,
    avoid_ids: set[str] | None = None,
    include_avoided: bool = False,
    floor: int | None = None,
) -> list[dict[str, str]]:
    """Figures the post-pass would realistically keep for THIS step.

    ``figure_embed_quota`` only looks at catalog size, so a step whose catalog
    holds 16 figures but whose topic only matches one of them gets asked for 4
    embeds — the refine pass can never satisfy that, because the polish pass
    drops everything below FIGURE_RELEVANCE_FLOOR. Sizing the quota with the
    same scorer keeps the gate and the post-pass consistent.
    """
    rows = _usable_figures(list(figures or []))
    query = " ".join(
        part.strip()
        for part in (title or "", description or "", focus_query or "")
        if part and part.strip()
    )
    avoid = {str(x).lower() for x in (avoid_ids or set()) if x}
    threshold = FIGURE_RELEVANCE_FLOOR if floor is None else floor
    out: list[dict[str, str]] = []
    for fig in rows:
        if not isinstance(fig, dict):
            continue
        bid = str(fig.get("block_id") or "").lower()
        if bid and bid in avoid and not include_avoided:
            continue
        if query:
            try:
                score = _score_figure_for_query(fig, query, anchor=query)
            except Exception:  # noqa: BLE001
                score = threshold
            if score < threshold:
                continue
        out.append(fig)
    return out


def _token_set(text: str) -> set[str]:
    raw = (text or "").lower()
    parts = re.findall(r"[\u4e00-\u9fff]{2,}|[a-z]{2,}|\d+[-–—]\d+", raw)
    stop = {
        "示意",
        "图示",
        "教材",
        "插图",
        "系统",
        "交易",
        "如图",
        "所示",
        "日线",
        "周线",
        "分钟",
        "参数",
        "设置",
        "配置",
        "调整",
        "理解",
        "掌握",
        "解析",
        "明确",
        "熟悉",
        "均线",
        "个股",
        "大盘",
        "软件",
        "说明",
        "方法",
        "要求",
        "原则",
        "模块",
        "模型",
        "框图",
        "流程",
        "层次",
        "分层",
        "结构",
        "下面",
        "展示",
        "开发",
        "主机",
        "环境",
        "具体",
        "实现",
        "机制",
        "生成",
        "嵌入式",
    }
    return {p for p in parts if p not in stop and not _GENERIC_CAPTION_RE.match(p)}


def _period_preference(text: str) -> str | None:
    """Return day|week|minute from title/focus — ignore mixed body mentions."""
    t = text or ""
    if re.search(r"分钟|短周期|分时", t):
        return "minute"
    if re.search(r"周线", t):
        return "week"
    if re.search(r"日线", t):
        return "day"
    return None


def _caption_subject(cap: str) -> str:
    body = re.sub(r"^图\s*\d+\s*[-–—]\s*\d+\s*", "", cap or "")
    return re.split(r"[—–\-]", body, maxsplit=1)[0].strip()


def _extract_cited_fig_nums(text: str) -> list[str]:
    """Figure numbers explicitly referenced in prose (如图1-9 / Figure 1.1 / Fig. 2.3)."""
    found: list[str] = []
    seen: set[str] = set()
    for m in _FIG_NUM_RE.finditer(text or ""):
        num = re.sub(r"\s+", "", m.group(1)).replace("–", "-").replace("—", "-")
        if num and num not in seen:
            seen.add(num)
            found.append(num)
    return found


def _score_figure_for_query(
    fig: dict[str, str],
    query: str,
    *,
    anchor: str | None = None,
) -> int:
    """
    Relevance score: needs concrete evidence (fig_num cite, subject/ticker in
    context, or strong caption overlap). Period alone must not pass the floor.
    """
    if not _figure_is_usable(fig):
        return -1000
    cap = fig.get("caption") or ""
    q = query or ""
    period_src = (anchor or "").strip() or q
    score = 0
    evidence = 0  # counts hard relevance signals

    num_f = fig.get("fig_num") or _fig_num(cap) or ""
    cited = set(_extract_cited_fig_nums(f"{anchor or ''}\n{q}"))
    if num_f and num_f in cited:
        score += 120
        evidence += 2
    # Single explicit 图X-Y as the whole local query
    lone = _fig_num(q.strip()) if re.fullmatch(r"\s*图\s*\d+\s*[-–—]\s*\d+\s*", q.strip() or "") else None
    if lone and num_f and lone == num_f:
        score += 120
        evidence += 2

    subject = _caption_subject(cap)
    if subject and len(subject) >= 2:
        mentions = len(re.findall(re.escape(subject), q))
        in_anchor = bool(anchor and subject in anchor)
        # Require teaching context around the subject, or repeated mention.
        pedagogic = bool(
            re.search(
                rf"(?:图|如图|见图|案例|形态|买入|卖出|演示|示例|以.{{0,6}}为例).{{0,48}}{re.escape(subject)}"
                rf"|{re.escape(subject)}.{{0,48}}(?:图|如图|见图|案例|形态|日线|周线|分钟|均线)",
                q,
            )
        )
        if mentions >= 2 or pedagogic or in_anchor:
            score += 55
            evidence += 1
            if mentions >= 2:
                score += 10
        elif mentions == 1:
            # A single bare name drop is too weak to justify embedding.
            score += 12

    anchor_tokens = _token_set(anchor or "")
    q_tokens = _token_set(q)
    c_tokens = _token_set(cap)
    # Caption subject tokens still help ranking, but alone do not create evidence.
    subj_tokens = _token_set(subject)
    hard_hit = len(subj_tokens & (q_tokens | anchor_tokens))
    if hard_hit and evidence:
        score += 20 * hard_hit
    soft_hit = len((c_tokens - subj_tokens) & (q_tokens | anchor_tokens))
    score += 4 * soft_hit

    # Hard gate: declared suitable_contexts must fit this step/query.
    # Explicit fig_num citation already counted as evidence above.
    if not figure_context_applicable(fig, q, anchor=anchor):
        return FIGURE_RELEVANCE_FLOOR - 1
    # Hard gate: 编译/链接 prose must not keep a 蓝牙/OSI figure (etc.).
    if figure_topic_conflict(fig, q, anchor=anchor):
        return FIGURE_RELEVANCE_FLOOR - 1

    # Primary signal: parsed depiction (teaching_point / vision_summary / object_identity)
    # must line up with local prose — this is why figures were vision-annotated.
    dep_q = f"{anchor or ''}\n{q}".strip()
    dep_fit = _depiction_fit(dep_q, fig)
    if dep_fit >= 10:
        score += 24 + min(dep_fit, 60)
        evidence += 1
        if dep_fit >= 20:
            evidence += 1
            score += 20
    elif not (num_f and num_f in cited):
        # No cite + depiction doesn't match local context → reject.
        return FIGURE_RELEVANCE_FLOOR - 1

    # Secondary: full meaning blob token/phrase overlap.
    meaning = _figure_meaning_blob(fig)
    if not _vision_agrees_with_caption(fig):
        meaning = _figure_depiction_blob(fig)
    m_tokens = _token_set(meaning)
    meaning_hit = len(m_tokens & (q_tokens | anchor_tokens))
    phrase_hit = 0
    for src in (anchor or "", q):
        chars = re.findall(r"[\u4e00-\u9fff]", src)
        for n in (6, 5, 4):
            if len(chars) < n:
                continue
            for i in range(0, len(chars) - n + 1):
                frag = "".join(chars[i : i + n])
                if frag and frag in meaning:
                    phrase_hit += 1
                    break
            if phrase_hit:
                break
        if phrase_hit:
            break
    if meaning_hit or phrase_hit:
        score += 16 * max(meaning_hit, 1) + (20 if phrase_hit else 0)
        if meaning_hit >= 2 or phrase_hit:
            score += 8

    # Bonus when suitable_contexts explicitly overlap the step (applicability confirmed).
    suitable_hit = 0
    for ctx in _split_pipe_fields(fig.get("suitable_contexts")):
        if len(ctx) >= 2 and (ctx in q or ctx in (anchor or "")):
            suitable_hit += 1
        elif _token_set(ctx) & (q_tokens | anchor_tokens):
            suitable_hit += 1
    if suitable_hit:
        score += 40 + 10 * min(suitable_hit, 3)
        evidence += 1

    period = _period_preference(period_src)
    has_week = bool(re.search(r"周线", cap))
    has_minute = bool(re.search(r"分钟|分时", cap))
    has_day = bool(re.search(r"日线", cap))
    period_ok = False
    if period == "week":
        period_ok = has_week
        score += 12 if has_week else -35
    elif period == "minute":
        period_ok = has_minute
        score += 12 if has_minute else -35
    elif period == "day":
        period_ok = has_day
        score += 10 if has_day else -35

    # Soft demo-stock hint only when context already talks about the setup example.
    if evidence and re.search(r"13\D*34\D*55|深深宝|改.*均线|参数", q) and "深深宝" in cap:
        score += 15

    if num_f:
        score += 3

    # No hard evidence → collapse score so period-only matches fail the floor.
    if evidence <= 0:
        score = min(score, FIGURE_RELEVANCE_FLOOR - 1)
        if period_ok:
            # Keep a tiny signal for debugging/ranking, still below floor.
            score = max(score, 10)
    return score


def _pick_figure(
    figures: list[dict[str, str]],
    query: str,
    *,
    used: set[str],
    anchor: str | None = None,
    min_score: int = FIGURE_RELEVANCE_FLOOR,
) -> dict[str, str] | None:
    used_l = {str(x).lower() for x in used}
    pool = [
        f for f in _usable_figures(figures) if str(f["block_id"]).lower() not in used_l
    ]
    if not pool:
        return None

    def _tie_break(fig: dict[str, str]) -> tuple[int, int]:
        num = fig.get("fig_num") or ""
        m = re.match(r"(\d+)-(\d+)", num)
        if m:
            return (int(m.group(1)), int(m.group(2)))
        try:
            return (0, int(fig.get("page") or "0"))
        except ValueError:
            return (0, 0)

    def _content_fit(fig: dict[str, str]) -> int:
        """Rank by parsed depiction fit against local prose (not fig_num order)."""
        return _depiction_fit(f"{anchor or ''}\n{query or ''}", fig)

    # Explicit 图X-Y still must clear relevance — wrong alts / stray cites must not lock in.
    num = _fig_num(query) if re.search(r"图\s*\d+", query or "") else None
    if not num:
        num = _fig_num(anchor or "") if anchor and re.fullmatch(
            r".*图\s*\d+\s*[-–—]\s*\d+\s*", (anchor or "").strip()
        ) else None
    if num:
        for fig in pool:
            if fig.get("fig_num") != num:
                continue
            if figure_topic_conflict(fig, query, anchor=anchor):
                break
            if _score_figure_for_query(fig, query, anchor=anchor) >= min_score:
                return fig
            break

    ranked = sorted(
        (
            (
                _score_figure_for_query(f, query, anchor=anchor),
                _content_fit(f),
                # Prefer earlier textbook figures on residual ties (stable, not "latest wins").
                tuple(-x for x in _tie_break(f)),
                f,
            )
            for f in pool
            if not figure_topic_conflict(f, query, anchor=anchor)
        ),
        key=lambda x: (x[0], x[1], x[2]),
        reverse=True,
    )
    if not ranked:
        return None
    best_score, _fit, _tb, best = ranked[0]
    if best_score >= min_score:
        return best
    return None


def is_valid_textbook_image_url(url: str, book_id: str | None = None) -> bool:
    value = (url or "").strip()
    if not value:
        return False
    if book_id:
        if re.search(
            rf"(?:/study-api)?/bookgraph/books/{re.escape(book_id)}/images/{_UUID_RE.pattern}",
            value,
            re.I,
        ):
            return True
        if re.search(
            rf"/api/books/{re.escape(book_id)}/images/{_UUID_RE.pattern}",
            value,
            re.I,
        ):
            return True
    # Generic valid bookgraph figure URL
    if re.search(
        rf"(?:/study-api)?/bookgraph/books/{_UUID_RE.pattern}/images/{_UUID_RE.pattern}",
        value,
        re.I,
    ):
        return True
    if re.search(rf"/api/books/{_UUID_RE.pattern}/images/{_UUID_RE.pattern}", value, re.I):
        return True
    return False


def _figure_cluster_key(fig: dict[str, str]) -> str:
    """Group similar demo shots (same period + rough subject) for diversity."""
    cap = fig.get("caption") or ""
    period = "week" if "周线" in cap else "min" if re.search(r"分钟|分时", cap) else "day" if "日线" in cap else "other"
    # strip fig num prefix for subject
    subject = re.sub(r"^图\s*\d+\s*[-–—]\s*\d+\s*", "", cap)
    subject = re.sub(r"[—–\-].*$", "", subject).strip()[:12]
    return f"{period}:{subject}"


def _pick_relevant_figures(
    figures: list[dict[str, str]],
    query: str,
    *,
    used: set[str],
    limit: int,
    anchor: str | None = None,
    min_score: int = FIGURE_RELEVANCE_FLOOR,
) -> list[dict[str, str]]:
    """Pick up to `limit` figures that clear the relevance floor (no padding)."""
    if limit <= 0:
        return []
    used_l = {str(x).lower() for x in used}
    pool = [
        f for f in _usable_figures(figures) if str(f["block_id"]).lower() not in used_l
    ]
    by_num = {f.get("fig_num"): f for f in pool if f.get("fig_num")}
    picked: list[dict[str, str]] = []
    picked_ids: set[str] = set()

    # 1) Explicit citations in prose / focus first.
    for num in _extract_cited_fig_nums(f"{anchor or ''}\n{query}"):
        fig = by_num.get(num)
        if not fig or str(fig["block_id"]).lower() in used_l or fig["block_id"] in picked_ids:
            continue
        picked.append(fig)
        picked_ids.add(fig["block_id"])
        if len(picked) >= limit:
            return picked

    # 2) Rank remaining by evidence-based score; stop when below floor.
    ranked = sorted(
        (
            (_score_figure_for_query(f, query, anchor=anchor), f)
            for f in pool
            if f["block_id"] not in picked_ids
        ),
        key=lambda x: x[0],
        reverse=True,
    )
    cited_nums = set(_extract_cited_fig_nums(f"{anchor or ''}\n{query}"))
    for score, fig in ranked:
        if len(picked) >= limit:
            break
        if score < min_score:
            break
        key = _figure_cluster_key(fig)
        same = sum(1 for p in picked if _figure_cluster_key(p) == key)
        # Without an explicit 图X-Y cite, one chart per subject/period is enough.
        allow = 2 if fig.get("fig_num") in cited_nums else 1
        if same >= allow:
            continue
        picked.append(fig)
        picked_ids.add(fig["block_id"])
    return picked


_REUSE_PROSE_RE = re.compile(
    r"回引|承接|前文|上[一章步节]|已介绍|已讲|如前|回顾|对照前文|再次引用|如前所述|前面.*图"
)


def repair_textbook_figure_markdown(
    content: str,
    figures: list[dict[str, str]],
    *,
    book_id: str,
    min_embed: int = 0,
    target_embed: int | None = None,
    focus_query: str | None = None,
    avoid_figure_ids: set[str] | None = None,
) -> str:
    """
    Fix invented/empty/wrong image markdown from the LLM.
    - Rewrite invalid ![alt](url) only when a relevant catalog match exists
    - Drop unbound / irrelevant image refs rather than substituting random charts
    - Drop prior-step figures unless nearby prose marks 回引/承接
    - Optionally inject up to target_embed figures that clear relevance floor
    """
    text = content or ""
    if not figures:
        def _drop_invalid(match: re.Match[str]) -> str:
            alt, url = match.group(1), match.group(2)
            if is_valid_textbook_image_url(url, book_id):
                return match.group(0)
            return alt.strip() or ""

        return _MD_IMG_RE.sub(_drop_invalid, text)

    used: set[str] = set()
    by_id = {f["block_id"]: f for f in figures}
    focus = (focus_query or "").strip()
    avoid = {str(x).lower() for x in (avoid_figure_ids or set()) if x}

    def _local_allows_reuse(start: int, end: int) -> bool:
        window = text[max(0, start - 220) : min(len(text), end + 80)]
        return bool(_REUSE_PROSE_RE.search(window))

    def _context_query(alt: str, start: int, end: int) -> str:
        window = text[max(0, start - 220) : min(len(text), end + 260)]
        window = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", window)
        alt_s = (alt or "").strip()
        # Prose neighborhood is authoritative. A wrong LLM alt like
        # 「图2-11 Java…」 must not force _pick_figure back onto that number.
        prose_nums = set(_extract_cited_fig_nums(window))
        alt_num = _fig_num(alt_s) or ""
        if re.fullmatch(r"图\s*\d+\s*[-–—]\s*\d+", alt_s) and alt_num in prose_nums:
            return f"{alt_s}\n{window}"
        if alt_num and alt_num in prose_nums:
            return f"{alt_s}\n{window}"
        if _fig_num(alt_s) and re.search(r"(日线|周线|分钟)图|—|–", alt_s):
            return window
        # Strip leading 图X-Y from long alts so they don't dominate ranking.
        scrubbed = re.sub(
            r"^(?:图|Figure|Fig\.?)\s*\d+\s*[-–—.．]\s*\d+\s*",
            "",
            alt_s,
            flags=re.I,
        ).strip()
        return f"{scrubbed}\n{window}" if scrubbed else window

    def _format_embed(fig: dict[str, str], alt: str) -> str:
        # Always prefer catalog-derived alt so polluted vision obj_id / LLM alts
        # (e.g. HTML figure labeled "C语言编译") cannot stick.
        if alt.strip() and re.fullmatch(
            r"(?:图|Figure|Fig\.?)\s*\d+\s*[-–—.．]\s*\d+", alt.strip(), re.I
        ):
            cap = alt.strip()
        else:
            cap = _figure_alt_text(fig)
        return f"![{_safe_md_image_alt(cap)}]({fig['url']})"

    def _repl(match: re.Match[str]) -> str:
        alt, url = match.group(1), (match.group(2) or "").strip()
        query = _context_query(alt, match.start(), match.end())
        bound: dict[str, str] | None = None
        if is_valid_textbook_image_url(url, book_id):
            ids = _UUID_RE.findall(url)
            if len(ids) >= 2:
                bound = by_id.get(ids[1])
        alt_num = _fig_num(alt)
        short_cite = bool(
            alt_num and re.fullmatch(r"图\s*\d+\s*[-–—]\s*\d+", (alt or "").strip())
        )
        if short_cite:
            # Require nearby prose citation — bare alt「图1-7」alone is not enough.
            near = text[max(0, match.start() - 280) : min(len(text), match.end() + 80)]
            near = near.replace(match.group(0), " ")
            if alt_num and alt_num in _extract_cited_fig_nums(near):
                for fig in _usable_figures(figures):
                    if fig.get("fig_num") == alt_num and fig["block_id"] not in used:
                        # Number cite alone is not enough if topic conflicts.
                        if figure_topic_conflict(fig, query, anchor=focus or None):
                            break
                        if _score_figure_for_query(
                            fig, query, anchor=focus or None
                        ) < FIGURE_RELEVANCE_FLOOR:
                            break
                        bid_l = str(fig["block_id"]).lower()
                        if bid_l in avoid and not _local_allows_reuse(
                            match.start(), match.end()
                        ):
                            break
                        used.add(fig["block_id"])
                        return _format_embed(fig, alt)

        # Keep existing URL only if it is still relevant to local context.
        # Citation of 图X-Y must still clear relevance / topic conflict (via score).
        if bound and _figure_is_usable(bound) and bound["block_id"] not in used:
            bid_l = str(bound["block_id"]).lower()
            if bid_l in avoid and not _local_allows_reuse(match.start(), match.end()):
                # Prior-step figure without 回引 framing → drop (don't re-introduce).
                pass
            else:
                local_score = _score_figure_for_query(bound, query, anchor=focus or None)
                if local_score >= FIGURE_RELEVANCE_FLOOR:
                    used.add(bound["block_id"])
                    return _format_embed(bound, alt)

        best = _pick_figure(
            figures,
            query,
            used=used | {b for b in avoid},
            anchor=focus or None,
        )
        # Explicit 回引 may replace with an avoided figure only when prose allows.
        if (
            not best
            and bound
            and str(bound.get("block_id") or "").lower() in avoid
            and _local_allows_reuse(match.start(), match.end())
            and _figure_is_usable(bound)
            and bound["block_id"] not in used
            and _score_figure_for_query(bound, query, anchor=focus or None)
            >= FIGURE_RELEVANCE_FLOOR
        ):
            best = bound
        if best:
            used.add(best["block_id"])
            return _format_embed(best, alt)
        # No relevant match — drop the broken/irrelevant image rather than乱用.
        return ""

    repaired = _MD_IMG_RE.sub(_repl, text)
    repaired = re.sub(r"\n{3,}", "\n\n", repaired)

    def _usable_embed(url: str) -> bool:
        if not is_valid_textbook_image_url(url, book_id):
            return False
        ids = _UUID_RE.findall(url)
        if len(ids) < 2:
            return False
        bound = by_id.get(ids[1])
        return bool(bound and _figure_is_usable(bound))

    # Only inject for figure numbers the prose explicitly cites (如图1-9) but
    # did not embed. Never pad to target_embed with weakly related charts.
    cited_nums = _extract_cited_fig_nums(repaired)
    embedded_nums: set[str] = set()
    for alt, url in _MD_IMG_RE.findall(repaired):
        if not _usable_embed(url):
            continue
        n = _fig_num(alt) or ""
        if n:
            embedded_nums.add(n)
    missing_cites = [n for n in cited_nums if n not in embedded_nums]
    if missing_cites:
        by_num = {
            (f.get("fig_num") or _fig_num(f.get("caption") or "") or ""): f
            for f in _usable_figures(figures)
            if f["block_id"] not in used
        }
        inject_figs: list[dict[str, str]] = []
        for n in missing_cites:
            fig = by_num.get(n)
            if not fig:
                continue
            bid_l = str(fig.get("block_id") or "").lower()
            # Prior-step figures: only inject when body already frames 回引/承接.
            if bid_l in avoid and not _REUSE_PROSE_RE.search(repaired):
                continue
            # Prose may invent a wrong 图号; only inject if topic fits focus/body.
            inj_q = f"{focus}\n{repaired}"[:1200]
            if figure_topic_conflict(fig, inj_q, anchor=focus or None):
                continue
            if _score_figure_for_query(fig, inj_q, anchor=focus or None) < FIGURE_RELEVANCE_FLOOR:
                continue
            used.add(fig["block_id"])
            inject_figs.append(fig)
            if len(inject_figs) >= max(1, int(target_embed or 0) or 3):
                break
        if inject_figs:
            repaired = _distribute_figure_embeds(
                repaired, [f["embed"] for f in inject_figs]
            )
            repaired = _relocate_cited_embeds(repaired, inject_figs)

    # Drop leading/orphan embeds that have no nearby 如图/见图 citation.
    repaired = _drop_uncited_embeds(repaired)
    # One article → one embed per image block (no duplicate dumps).
    repaired = _dedupe_figure_embeds(repaired)
    return repaired


_CALLBACK_FIG_MENTION_RE = re.compile(
    r"(?:承接前文|前文|上[一章步节]|已经展示过|已展示|已介绍过的?)"
    r"[^\n。]{0,20}图\s*(\d+\s*[-–—]\s*\d+)"
    r"|(?:图\s*(\d+\s*[-–—]\s*\d+))[^\n。]{0,16}(?:已经展示|已展示|前文已)"
)

_DOWN_PROMISE_RE = re.compile(
    r"(?:下图|如下图|上面?这张图|下面这张图|如图所示|图示如下)"
    r"[^\n]{0,72}"
)

_HEADING_LINE_RE = re.compile(r"^(#{1,4})\s+(.+)$", re.M)


def ensure_callback_figure_embeds(
    content: str,
    figures: list[dict[str, str]],
    *,
    required: list[dict[str, Any]] | None = None,
) -> str:
    """If prose says 承接前文图X but never embeds it, paste the catalog embed nearby.

    Also forces embeds for explicitly required callback assignments.
    """
    text = content or ""
    if not text or not figures:
        return text

    by_num: dict[str, list[dict[str, str]]] = {}
    by_id: dict[str, dict[str, str]] = {}
    for f in _usable_figures(figures):
        bid = str(f.get("block_id") or "")
        if bid:
            by_id[bid.lower()] = f
        num = f.get("fig_num") or _fig_num(f.get("caption") or "") or ""
        if num:
            by_num.setdefault(num, []).append(f)

    def _embedded_nums(body: str) -> set[str]:
        out: set[str] = set()
        for alt, url in _MD_IMG_RE.findall(body):
            n = _fig_num(alt) or ""
            if n:
                out.add(n)
            ids = _UUID_RE.findall(url or "")
            if ids:
                fig = by_id.get(ids[-1].lower())
                if fig and fig.get("fig_num"):
                    out.add(str(fig["fig_num"]))
        return out

    def _format_embed(fig: dict[str, str]) -> str:
        url = (fig.get("url") or "").strip()
        if not url:
            return ""
        # Always rebuild alt from catalog — never trust LLM / polluted vision labels.
        return f"![{_safe_md_image_alt(_figure_alt_text(fig))}]({url})"

    def _pick_num(num: str, local: str) -> dict[str, str] | None:
        cands = by_num.get(num) or []
        if not cands:
            return None
        if len(cands) == 1:
            return cands[0]
        ranked = sorted(
            (
                (_score_figure_for_query(f, local, anchor=local[:80]), f)
                for f in cands
            ),
            key=lambda x: x[0],
            reverse=True,
        )
        return ranked[0][1] if ranked else None

    def _window_has_fig(window: str, fig: dict[str, str]) -> bool:
        """True only when the needed figure (by id or fig_num) is already nearby."""
        bid = str(fig.get("block_id") or "").lower()
        num = str(fig.get("fig_num") or "")
        for alt, url in _MD_IMG_RE.findall(window):
            ids = _UUID_RE.findall(url or "")
            if bid and ids and ids[-1].lower() == bid:
                return True
            alt_n = _fig_num(alt) or ""
            if num and alt_n == num:
                return True
            if ids:
                other = by_id.get(ids[-1].lower())
                if other and num and (other.get("fig_num") or "") == num:
                    return True
        return False

    def _insert_after_span(body: str, end: int, embed: str) -> str:
        # Insert close to the mention (≤160 chars), not after a whole long paragraph.
        tail = body[end:]
        window = body[end : min(len(body), end + 280)]
        # Caller already verified the *needed* fig isn't here; don't bail on other imgs.
        m = re.match(r".{0,160}?[。！？]", tail, re.S)
        if not m:
            m = re.match(r".{0,100}?[，；;\n]", tail, re.S)
        if not m:
            m = re.match(r".{0,60}", tail, re.S)
        cut = end + (m.end() if m else 0)
        return body[:cut].rstrip() + "\n\n" + embed + "\n\n" + body[cut:].lstrip()

    # (fig, mention_end_pos or None)
    jobs: list[tuple[dict[str, str], int | None]] = []
    seen_need: set[str] = set()

    def _need(fig: dict[str, str] | None, at: int | None = None) -> None:
        if not fig:
            return
        bid = str(fig.get("block_id") or "").lower()
        if not bid or bid in seen_need:
            return
        seen_need.add(bid)
        jobs.append((fig, at))

    for item in required or []:
        if not isinstance(item, dict):
            continue
        mode = str(item.get("mode") or "callback").lower()
        if mode not in {"callback", "reuse", "primary"}:
            continue
        bid = str(item.get("block_id") or "").lower()
        fig = by_id.get(bid)
        if not fig:
            num = str(item.get("fig_num") or "").strip()
            fig = _pick_num(num, "") if num else None
        if mode in {"callback", "reuse"}:
            _need(fig, None)

    for m in _CALLBACK_FIG_MENTION_RE.finditer(text):
        raw = m.group(1) or m.group(2) or ""
        num = re.sub(r"\s+", "", raw).replace("–", "-").replace("—", "-")
        if not num:
            continue
        # Always ensure near the mention even if embedded elsewhere in the article.
        local = text[max(0, m.start() - 80) : min(len(text), m.end() + 160)]
        window = text[m.end() : m.end() + 300]
        picked = _pick_num(num, local)
        if picked and _window_has_fig(window, picked):
            continue
        _need(picked, m.end())

    if not jobs:
        return text

    # Insert from end so earlier offsets stay valid.
    for fig, at in sorted(jobs, key=lambda j: -(j[1] if j[1] is not None else -1)):
        bid = str(fig.get("block_id") or "").lower()
        embed = _format_embed(fig)
        if not embed:
            continue
        if at is not None:
            # Skip only if a *valid* markdown image for this block already follows.
            window = text[at : at + 320]
            already = False
            for _alt, url in _MD_IMG_RE.findall(window):
                ids = _UUID_RE.findall(url or "")
                if ids and ids[-1].lower() == bid:
                    already = True
                    break
            if already:
                continue
            # Strip broken ![alt-with-]...](url) debris so insert isn't blocked visually.
            text = (
                text[:at]
                + re.sub(
                    r"!\[([^\]]*)\$.*?$\]\([^)]*\)",
                    "",
                    text[at : at + 400],
                    count=1,
                    flags=re.S,
                )
                + text[at + 400 :]
            )
            text = _insert_after_span(text, at, embed)
        else:
            num = str(fig.get("fig_num") or "")
            if num and any(
                bid and bid in (url or "").lower()
                for _, url in _MD_IMG_RE.findall(text)
            ):
                continue
            cite = re.search(rf"图\s*{re.escape(num)}", text) if num else None
            if cite:
                text = _insert_after_span(text, cite.end(), embed)
            else:
                parts = text.split("\n\n", 1)
                if len(parts) == 2:
                    text = parts[0] + "\n\n" + embed + "\n\n" + parts[1]
                else:
                    text = text.rstrip() + "\n\n" + embed + "\n"
        text = re.sub(r"\n{3,}", "\n\n", text)

    return text


# Speculative 下图 fills need a higher bar than explicit 图X-Y cites.
_PROMISED_MIN_SCORE = FIGURE_RELEVANCE_FLOOR + 25


def ensure_promised_figure_embeds(
    content: str,
    figures: list[dict[str, str]],
    *,
    focus_query: str | None = None,
) -> str:
    """If prose says 下图/如图所示 but no image follows, pick a matching catalog figure.

    Conservative: prefer keeping a locally-OK nearby image; never replace with a
    weak/step-title-only match; require local claim evidence for new inserts.
    """
    text = content or ""
    if not text or not figures:
        return text
    focus = (focus_query or "").strip()
    cue_re = re.compile(
        r"(?:下图|如下图|上面?这张图|下面这张图|如图所示|图示如下)"
    )
    by_id = {
        str(f.get("block_id") or "").lower(): f
        for f in _usable_figures(figures)
        if f.get("block_id")
    }
    promises = list(_DOWN_PROMISE_RE.finditer(text))
    for m in reversed(promises):
        # Include the sentence after the cue — often "图中可见…" names the real subject.
        local = text[max(0, m.start() - 120) : min(len(text), m.end() + 220)]
        local = _MD_IMG_RE.sub(" ", local)
        claim = _prose_figure_claim(local)
        if claim:
            # Append following explanatory clause when claim itself is generic.
            trail = local.split(claim, 1)[-1]
            extra = re.search(
                r"[。；;\n](.{8,80}?(?:HTML|JavaScript|编译|解释|协议|分层|模型|流程|架构)[^。；;\n]{0,40})",
                trail,
            )
            if extra:
                claim = f"{claim} {extra.group(1).strip()}"
        # Query = claim only. Appending the wide local window pulls neighboring
        # paragraphs (e.g. OSI) and hijacks picks away from 编译/脚本 figures.
        q = (claim or local[:180]).strip()
        local_anchor = (claim or local)[:120]
        cited = _extract_cited_fig_nums(m.group(0) + " " + local)
        picked: dict[str, str] | None = None
        min_sc = FIGURE_RELEVANCE_FLOOR if cited else _PROMISED_MIN_SCORE
        if cited:
            by_num: dict[str, dict[str, str]] = {}
            for f in _usable_figures(figures):
                n = f.get("fig_num") or _fig_num(f.get("caption") or "") or ""
                if n and n not in by_num:
                    by_num[n] = f
            for n in cited:
                cand = by_num.get(n)
                if not cand:
                    continue
                if figure_topic_conflict(cand, q, anchor=local_anchor):
                    continue
                if _score_figure_for_query(cand, q, anchor=local_anchor) >= min_sc:
                    picked = cand
                    break
        if not picked:
            # Do NOT globally exclude already-embedded figures: a correct figure
            # sitting in the wrong section would force a worse substitute here.
            # Dedupe later keeps the copy next to the matching 下图/承接 claim.
            picked = _pick_figure(
                figures,
                q,
                used=set(),
                anchor=local_anchor,
                min_score=min_sc,
            )
        # Require the claim to match parsed depiction (teach/vision/obj).
        if picked and claim and len(claim) >= 6 and not cited:
            if _depiction_fit(claim, picked) < 12:
                picked = None
        if not picked or figure_topic_conflict(picked, q, anchor=local_anchor):
            picked = None
        elif _score_figure_for_query(picked, q, anchor=local_anchor) < min_sc:
            picked = None
        elif not cited and _depiction_fit(q, picked) < 12:
            picked = None

        cue = cue_re.search(m.group(0))
        cue_at = m.start() + (cue.start() if cue else 0)
        near = text[cue_at : min(len(text), cue_at + 360)]
        near_imgs = list(_MD_IMG_RE.finditer(near))
        if near_imgs and near_imgs[0].start() <= 280:
            first = near_imgs[0]
            ids = _UUID_RE.findall(first.group(2) or "")
            near_fig = by_id.get(ids[-1].lower()) if ids else None
            near_q = _MD_IMG_RE.sub(" ", text[max(0, cue_at - 80) : cue_at + first.start() + 40])
            near_fit = _depiction_fit(claim or near_q, near_fig) if near_fig else 0
            pick_fit = _depiction_fit(q, picked) if picked else 0
            near_ok = bool(
                near_fig
                and near_fit >= 12
                and not figure_topic_conflict(near_fig, near_q, anchor=local_anchor)
                and _score_figure_for_query(near_fig, near_q, anchor=local_anchor)
                >= FIGURE_RELEVANCE_FLOOR
                # Keep only if not clearly worse than the best depiction match.
                and (not picked or near_fit + 8 >= pick_fit)
            )
            if near_ok:
                continue
            # Nearby image is wrong or weaker: drop it, then insert the better pick.
            abs_start = cue_at + first.start()
            abs_end = cue_at + first.end()
            text = text[:abs_start] + text[abs_end:]
            text = re.sub(r"\n{3,}", "\n\n", text)
            if not picked:
                continue
        elif not picked:
            continue

        url = (picked.get("url") or "").strip()
        if not url:
            continue
        emb = f"![{_safe_md_image_alt(_figure_alt_text(picked))}]({url})"
        pick_id = str(picked.get("block_id") or "").lower()
        # Recompute cue after possible deletion.
        tail = text[cue_at:]
        sm = re.search(r".{0,220}?[。！？]", tail, re.S)
        if not sm:
            sm = re.match(r".{0,140}", tail, re.S)
        cut = cue_at + (sm.end() if sm else 0)
        after = text[cut:].lstrip()
        am = _MD_IMG_RE.match(after)
        if am:
            ids2 = _UUID_RE.findall(am.group(2) or "")
            if ids2 and ids2[-1].lower() == pick_id:
                continue
        text = text[:cut].rstrip() + "\n\n" + emb + "\n\n" + text[cut:].lstrip()
        text = re.sub(r"\n{3,}", "\n\n", text)
    return text


def drop_locally_mismatched_embeds(
    content: str,
    figures: list[dict[str, str]],
    *,
    focus_query: str | None = None,
) -> str:
    """Drop embeds that conflict with their immediate prose neighborhood."""
    text = content or ""
    if not text or not figures:
        return text
    by_id = {
        str(f.get("block_id") or "").lower(): f
        for f in _usable_figures(figures)
        if f.get("block_id")
    }
    focus = (focus_query or "").strip()
    keep_spans: list[tuple[int, int]] = []  # ranges to delete
    for m in _MD_IMG_RE.finditer(text):
        url = (m.group(2) or "").strip()
        ids = _UUID_RE.findall(url)
        fig = by_id.get(ids[-1].lower()) if ids else None
        if not fig:
            keep_spans.append((m.start(), m.end()))
            continue
        # Protect true 回引 embeds sitting right after 承接前文图X.
        num = str(fig.get("fig_num") or "")
        look_back = text[max(0, m.start() - 280) : m.start()]
        protected = bool(
            num
            and re.search(
                rf"(?:承接前文|前文|已经展示过|已展示|已介绍过的?).{{0,20}}图\s*{re.escape(num)}",
                look_back,
            )
        )
        local = _MD_IMG_RE.sub(
            " ",
            text[max(0, m.start() - 220) : min(len(text), m.end() + 120)],
        )
        # Prefer neighborhood over step title so chapter-theme figures don't survive.
        if figure_topic_conflict(fig, local, anchor=None):
            if not protected:
                keep_spans.append((m.start(), m.end()))
                continue
        sc = _score_figure_for_query(fig, local, anchor=None)
        claim_local = _prose_figure_claim(local) or local
        dep_fit = _depiction_fit(claim_local, fig)
        if sc < FIGURE_RELEVANCE_FLOOR and not protected:
            keep_spans.append((m.start(), m.end()))
            continue
        # Must match parsed depiction (teach/vision/obj), not just coarse islands.
        if dep_fit < 10 and not protected:
            keep_spans.append((m.start(), m.end()))
            continue
        # Protected but hard island conflict vs local → still drop.
        if protected and figure_topic_conflict(fig, local, anchor=None):
            keep_spans.append((m.start(), m.end()))
    for start, end in reversed(keep_spans):
        text = text[:start] + text[end:]
    return re.sub(r"\n{3,}", "\n\n", text)


def _section_spans(text: str) -> list[tuple[int, int, str]]:
    """Return (start, end, heading_title) spans; include lead-in as 文首."""
    heads = list(_HEADING_LINE_RE.finditer(text or ""))
    if not heads:
        return [(0, len(text or ""), "文首")]
    spans: list[tuple[int, int, str]] = []
    if heads[0].start() > 0:
        spans.append((0, heads[0].start(), "文首"))
    for i, h in enumerate(heads):
        start = h.start()
        end = heads[i + 1].start() if i + 1 < len(heads) else len(text)
        spans.append((start, end, h.group(2).strip()))
    return spans


def _prose_len_before_embed(text: str, embed_start: int) -> int:
    """Chars of non-heading prose between previous heading and this embed."""
    before = text[:embed_start]
    last_h = None
    for m in _HEADING_LINE_RE.finditer(before):
        last_h = m
    start = last_h.end() if last_h else 0
    chunk = before[start:]
    chunk = _MD_IMG_RE.sub(" ", chunk)
    chunk = re.sub(r"^#+\s+.*$", " ", chunk, flags=re.M)
    return len(re.sub(r"\s+", "", chunk))


def _figure_section_score(fig: dict[str, str], section_title: str, section_body: str) -> int:
    blob = f"{section_title}\n{section_body[:900]}"
    score = _score_figure_for_query(fig, blob, anchor=section_title)
    if figure_topic_conflict(fig, blob, anchor=section_title):
        return -1000
    # Bonus when section title shares tokens with figure meaning
    mean_toks = _token_set(_figure_meaning_blob(fig))
    title_toks = _token_set(section_title)
    score += 8 * len(mean_toks & title_toks)
    return score


def relocate_misplaced_figure_embeds(
    content: str,
    figures: list[dict[str, str]],
    *,
    focus_query: str | None = None,
) -> str:
    """Move embeds stuck under empty headings / article start to a better section."""
    text = content or ""
    if not text or not figures:
        return text
    by_id = {str(f.get("block_id") or "").lower(): f for f in _usable_figures(figures)}
    focus = (focus_query or "").strip()
    spans = _section_spans(text)
    moves: list[tuple[int, int, str, dict[str, str]]] = []  # start,end,embed,fig

    for m in _MD_IMG_RE.finditer(text):
        url = (m.group(2) or "").strip()
        ids = _UUID_RE.findall(url)
        fig = by_id.get(ids[-1].lower()) if ids else None
        if not fig:
            # Try fig_num from alt
            num = _fig_num(m.group(1) or "") or ""
            if num:
                for f in by_id.values():
                    if (f.get("fig_num") or "") == num:
                        fig = f
                        break
        if not fig:
            continue
        prose_before = _prose_len_before_embed(text, m.start())
        rel = m.start() / max(1, len(text))
        local = text[max(0, m.start() - 220) : min(len(text), m.end() + 160)]
        local_plain = _MD_IMG_RE.sub(" ", local)
        # Do not relocate embeds that sit right after a 承接前文图X handoff.
        num = str(fig.get("fig_num") or "")
        protected = False
        if num:
            look_back = text[max(0, m.start() - 220) : m.start()]
            if re.search(
                rf"(?:承接前文|前文|已展示|已经展示).{{0,16}}图\s*{re.escape(num)}",
                look_back,
            ):
                protected = True
        stuck = prose_before < 48 or (rel < 0.08 and prose_before < 100)
        bad_fit = figure_topic_conflict(fig, local_plain, anchor=focus or None)
        claim = _prose_figure_claim(local_plain)
        claim_bad = False
        if claim:
            ct = _token_set(claim)
            mt = _token_set(_figure_meaning_blob(fig))
            if ct and mt and len(ct & mt) == 0 and len(ct) >= 2:
                claim_bad = True
        if protected and not claim_bad:
            continue
        if not (stuck or bad_fit or claim_bad):
            continue
        # Find best section (skip tiny lead-in unless nowhere else)
        best: tuple[int, int, str, int] | None = None  # start,end,title,score
        for st, en, title in spans:
            body = text[st:en]
            # Don't choose a section that is only the embed itself
            body_plain = _MD_IMG_RE.sub(" ", body)
            if len(re.sub(r"\s+", "", body_plain)) < 60 and title != "文首":
                # still ok if title is rich
                pass
            sc = _figure_section_score(fig, title, body_plain)
            if focus:
                sc = max(sc, _score_figure_for_query(fig, f"{focus}\n{title}\n{body_plain[:500]}", anchor=focus))
            if best is None or sc > best[3]:
                best = (st, en, title, sc)
        if not best or best[3] < FIGURE_RELEVANCE_FLOOR:
            # If claim_bad/conflict and nowhere good — drop embed (prose stays).
            if claim_bad or bad_fit:
                moves.append((m.start(), m.end(), "", fig))
            continue
        # If best section already contains this embed, and we're stuck at heading
        # of another section, move into best after first paragraph.
        bst, ben, btitle, bscore = best
        # Current section
        cur_title = "文首"
        for st, en, title in spans:
            if st <= m.start() < en:
                cur_title = title
                break
        if cur_title == btitle and not stuck and not claim_bad:
            continue
        if cur_title == btitle and stuck:
            # Same section but under empty heading → push after first paragraph
            pass
        elif bscore < _score_figure_for_query(fig, local_plain, anchor=focus or None) + 10 and not stuck and not claim_bad:
            continue
        moves.append((m.start(), m.end(), m.group(0), fig))

    if not moves:
        return text

    # Apply from end to start so offsets stay valid when deleting.
    moves_sorted = sorted(moves, key=lambda x: x[0], reverse=True)
    pending_insert: list[tuple[dict[str, str], str]] = []  # fig, embed markdown
    for start, end, emb, fig in moves_sorted:
        text = text[:start] + text[end:]
        text = re.sub(r"\n{3,}", "\n\n", text)
        if emb:
            pending_insert.append((fig, emb))

    # Recompute spans after deletions; insert each fig into best section.
    for fig, emb in reversed(pending_insert):
        spans = _section_spans(text)
        best = None
        for st, en, title in spans:
            body_plain = _MD_IMG_RE.sub(" ", text[st:en])
            sc = _figure_section_score(fig, title, body_plain)
            if best is None or sc > best[3]:
                best = (st, en, title, sc)
        if not best:
            text = text.rstrip() + "\n\n" + emb + "\n"
            continue
        st, en, title, _sc = best
        section = text[st:en]
        # Skip heading line
        hm = _HEADING_LINE_RE.match(section)
        body_start = hm.end() if hm else 0
        body = section[body_start:]
        # Insert after first substantial paragraph (>=40 chars)
        insert_at = None
        acc = 0
        for para in re.split(r"\n\n+", body):
            acc += len(para) + 2
            plain = re.sub(r"\s+", "", _MD_IMG_RE.sub("", para))
            if len(plain) >= 40:
                insert_at = body_start + acc
                break
        if insert_at is None:
            insert_at = len(section)
        # Avoid double embed in section
        if fig.get("block_id") and fig["block_id"] in section:
            continue
        new_section = section[:insert_at].rstrip() + "\n\n" + emb + "\n\n" + section[insert_at:].lstrip()
        text = text[:st] + new_section + text[en:]
        text = re.sub(r"\n{3,}", "\n\n", text)

    return text


def _strip_broken_md_images(text: str) -> str:
    """Remove ![alt](url) attempts whose alt contains unescaped ] (e.g. OCR $^{[6]}$)."""
    # $^{[6]}$ embeds a ']' that breaks standard ![alt](url) parsers.
    cleaned = re.sub(
        r"!\[[^\n]*?\$\{\^\[[0-9]+\]\}\$[^\n]*?\]\([^)]*\)",
        "",
        text or "",
    )
    # Any single-line alt that still has a raw ']' before the closing ](url).
    cleaned = re.sub(
        r"!\[[^\n\]]*\[[^\n]*?\]\([^)]*\)",
        "",
        cleaned,
    )
    return re.sub(r"\n{3,}", "\n\n", cleaned)


def align_catalog_embed_alts(
    content: str,
    figures: list[dict[str, str]],
) -> str:
    """Force ![alt](url) labels to catalog fig_num + display name for bound URLs."""
    by_id = {
        str(f.get("block_id") or "").lower(): f
        for f in _usable_figures(figures)
        if f.get("block_id")
    }
    if not by_id:
        return content or ""

    def _repl(match: re.Match[str]) -> str:
        url = (match.group(2) or "").strip()
        ids = _UUID_RE.findall(url)
        if not ids:
            return match.group(0)
        fig = by_id.get(ids[-1].lower())
        if not fig:
            return match.group(0)
        return f"![{_safe_md_image_alt(_figure_alt_text(fig))}]({fig.get('url') or url})"

    return _MD_IMG_RE.sub(_repl, content or "")


def polish_article_figures(
    content: str,
    figures: list[dict[str, str]],
    *,
    book_id: str,
    focus_query: str | None = None,
    avoid_figure_ids: set[str] | None = None,
    required: list[dict[str, Any]] | None = None,
) -> str:
    """Full post-pass: repair mismatches, fix layout, then fill promised/callback embeds."""
    text = _strip_broken_md_images(content or "")
    if book_id:
        text = repair_textbook_figure_markdown(
            text,
            figures,
            book_id=book_id,
            min_embed=0,
            target_embed=0,
            focus_query=focus_query,
            avoid_figure_ids=avoid_figure_ids,
        )
    # Layout first (may move early dumps); callback/promises last so they stay by 承接/下图.
    text = relocate_misplaced_figure_embeds(text, figures, focus_query=focus_query)
    text = ensure_promised_figure_embeds(text, figures, focus_query=focus_query)
    text = ensure_callback_figure_embeds(text, figures, required=required)
    text = align_catalog_embed_alts(text, figures)
    text = _dedupe_figure_embeds(text)
    # Drop step-title / island mismatches left by LLM or weak 下图 fills.
    text = drop_locally_mismatched_embeds(text, figures, focus_query=focus_query)
    # Re-assert true 回引贴图 after scrubbing; never re-run loose promised here.
    text = ensure_callback_figure_embeds(text, figures, required=required)
    text = align_catalog_embed_alts(text, figures)
    text = _dedupe_figure_embeds(text)
    text = drop_locally_mismatched_embeds(text, figures, focus_query=focus_query)
    return re.sub(r"\n{3,}", "\n\n", text)


def _drop_uncited_embeds(text: str) -> str:
    """Drop inventeds; keep valid catalog embeds.

    Chinese trading tutorials invent many 图X-Y refs — drop those when prose
    never cites that number. English textbooks (``Figure 1.1``) previously
    matched *no* Chinese cite pattern, which wiped *all* valid embeds. When no
    citations are found, keep valid BookGraph URLs instead of deleting them.
    """
    prose = _MD_IMG_RE.sub(" ", text or "")
    cited = set(_extract_cited_fig_nums(prose))
    if not cited:
        def _keep_valid(match: re.Match[str]) -> str:
            url = (match.group(2) or "").strip()
            if is_valid_textbook_image_url(url):
                return match.group(0)
            return ""

        cleaned = _MD_IMG_RE.sub(_keep_valid, text or "")
        return re.sub(r"\n{3,}", "\n\n", cleaned)

    def _keep(match: re.Match[str]) -> str:
        alt = match.group(1) or ""
        url = (match.group(2) or "").strip()
        num = _fig_num(alt)
        if num and num in cited:
            return match.group(0)
        # Numbered but uncited → likely invented 图X-Y padding.
        if num and num not in cited:
            return ""
        if is_valid_textbook_image_url(url):
            return match.group(0)
        return ""

    cleaned = _MD_IMG_RE.sub(_keep, text or "")
    return re.sub(r"\n{3,}", "\n\n", cleaned)


def _dedupe_figure_embeds(text: str) -> str:
    """Keep one embed per image UUID / fig_num — prefer the one near a 图X-Y / 承接 cite."""
    text = text or ""
    matches = list(_MD_IMG_RE.finditer(text))
    if not matches:
        return text

    def _local_score(m: re.Match[str], num: str, block_id: str) -> int:
        start = m.start()
        # Only look BACKWARD. Forward windows falsely credit an early dump when
        # the 承接前文句 comes later in the same section.
        look_back = text[max(0, start - 320) : start]
        score = 0
        if num and re.search(
            rf"(?:承接前文|前文|上[一章步节]|已经展示过|已展示|已介绍过的?).{{0,20}}图\s*{re.escape(num)}",
            look_back,
        ):
            score += 120
        elif num and re.search(
            rf"(?:如图|见图|下图|如下图).{{0,16}}图\s*{re.escape(num)}",
            look_back,
        ):
            score += 50
        if num and re.search(rf"图\s*{re.escape(num)}", look_back[-160:] if look_back else ""):
            score += 25
        # Prefer not sitting under a bare heading
        before = text[max(0, start - 80) : start]
        if re.search(r"#{1,4}\s+\S+[^\n]*\n\s*$", before):
            score -= 30
        prose = re.sub(r"\s+", "", _MD_IMG_RE.sub("", before))
        if len(prose) >= 40:
            score += 10
        return score

    best: dict[str, tuple[int, int]] = {}  # key -> (score, match_index)
    for i, m in enumerate(matches):
        alt, url = m.group(1) or "", (m.group(2) or "").strip()
        ids = _UUID_RE.findall(url)
        block_id = ids[-1] if ids else ""
        num = _fig_num(alt) or ""
        key = f"id:{block_id.lower()}" if block_id else (f"num:{num}" if num else f"i:{i}")
        sc = _local_score(m, num, block_id)
        prev = best.get(key)
        # On tie, prefer the later embed (callback re-paste after 承接).
        if prev is None or sc > prev[0] or (sc == prev[0] and i > prev[1]):
            best[key] = (sc, i)

    keep_idx = {idx for _, idx in best.values()}

    def _keep(match: re.Match[str]) -> str:
        # match positions — find index by start
        for i, m in enumerate(matches):
            if m.start() == match.start() and m.end() == match.end():
                return match.group(0) if i in keep_idx else ""
        return match.group(0)

    cleaned = _MD_IMG_RE.sub(_keep, text)
    return re.sub(r"\n{3,}", "\n\n", cleaned)


def _relocate_cited_embeds(text: str, figs: list[dict[str, str]]) -> str:
    """If prose cites 图X-Y, keep/move that embed near the citation."""
    # Distribution already spreads by heading; citations are honored at pick time.
    _ = figs
    return text


def _insert_embed_after_first_paragraph(section: str, embed: str) -> str:
    """Place embed after the first substantial paragraph in a section (not under bare heading)."""
    hm = _HEADING_LINE_RE.match(section)
    body_start = hm.end() if hm else 0
    head = section[:body_start]
    body = section[body_start:]
    acc = 0
    for para in re.split(r"\n\n+", body):
        acc += len(para) + 2
        plain = re.sub(r"\s+", "", _MD_IMG_RE.sub("", para))
        if len(plain) >= 40:
            return (
                head
                + body[:acc].rstrip()
                + "\n\n"
                + embed
                + "\n\n"
                + body[acc:].lstrip()
            )
    return section.rstrip() + "\n\n" + embed + "\n"


def _distribute_figure_embeds(text: str, embeds: list[str]) -> str:
    """Spread injected figures across sections AFTER first paragraph — never bare heading dumps."""
    if not embeds:
        return text
    # Keep quizzes / trailing fences at the end.
    quiz_split = re.search(r"\n:::(?:inline-quiz|quiz)\b", text)
    head = text if not quiz_split else text[: quiz_split.start()]
    tail = "" if not quiz_split else text[quiz_split.start() :]

    spans = _section_spans(head)
    headed = [(st, en, t) for st, en, t in spans if t != "文首"]
    if not headed:
        block = "\n\n".join(embeds)
        # Still avoid bare top dump: after first paragraph of whole article.
        return _insert_embed_after_first_paragraph(head, block) + tail

    out: list[str] = []
    last = 0
    for st, en, title in spans:
        out.append(head[last:st])
        section = head[st:en]
        if title != "文首":
            order = next(
                (k for k, (hst, hen, _) in enumerate(headed) if hst == st and hen == en),
                None,
            )
            if order is not None and order < len(embeds):
                section = _insert_embed_after_first_paragraph(section, embeds[order])
        out.append(section)
        last = en
    out.append(head[last:])
    body = "".join(out)
    leftover = embeds[len(headed) :]
    if leftover:
        body = body.rstrip() + "\n\n" + "\n\n".join(leftover) + "\n"
    return body + tail


def _format_code_layer(pack: dict[str, Any], budget: int = CODE_BUDGET) -> str:
    rows = pack.get("code_snippets")
    if not isinstance(rows, list) or not rows:
        return ""
    parts = [
        "【教材代码摘录 — 优先 verbatim】",
        "以下为 BookGraph CODE 块原文。讲解时应优先引用/轻度改编；禁止编造未出现的 API/函数名。",
    ]
    used = sum(len(p) for p in parts) + 2
    i = 0
    for s in rows:
        if not isinstance(s, dict):
            continue
        content = str(s.get("content") or "").strip()
        if not content:
            continue
        i += 1
        lang = str(s.get("language") or "").strip()
        fence = lang or "text"
        page = f" p.{s['page_number']}" if s.get("page_number") is not None else ""
        block = f"\n示例 {i}{page}{f' ({lang})' if lang else ''}:\n```{fence}\n{content[:1100]}\n```"
        if used + len(block) > budget:
            break
        parts.append(block)
        used += len(block)
    return "\n".join(parts) if len(parts) > 2 else ""


def _image_object_cluster(img: dict[str, Any]) -> str:
    """Bucket similar K-line / UI shots so catalog round-robins across subjects."""
    vision = img.get("vision") if isinstance(img.get("vision"), dict) else {}
    obj = str(
        img.get("object_identity") or (vision or {}).get("object_identity") or ""
    ).strip()
    cap = str(img.get("caption") or img.get("content") or "").strip()
    blob = f"{obj} {cap}"
    # Prefer ticker-like / proper-name chunk before generic 日线/周线.
    m = re.search(
        r"([\u4e00-\u9fff]{2,8}(?:科技|股份|软件|电子|网络|发展|股份|银行)?|\*ST[\u4e00-\u9fff]+|[A-Z]{2,6})",
        blob,
    )
    subject = m.group(1) if m else (obj[:10] or cap[:10] or "misc")
    period = (
        "week"
        if "周线" in blob
        else "min"
        if re.search(r"分钟|分时", blob)
        else "ui"
        if re.search(r"参数|对话框|设置|菜单|界面", blob)
        else "day"
        if "日线" in blob
        else "other"
    )
    return f"{period}:{subject}"


def diversify_pack_images(images: list[Any] | None) -> list[Any]:
    """Round-robin by object/period so early catalog slots are not one ticker family."""
    if not isinstance(images, list) or len(images) <= 2:
        return list(images or [])
    buckets: dict[str, list[Any]] = {}
    order: list[str] = []
    for img in images:
        if not isinstance(img, dict):
            continue
        key = _image_object_cluster(img)
        if key not in buckets:
            order.append(key)
            buckets[key] = []
        buckets[key].append(img)
    out: list[Any] = []
    while True:
        progressed = False
        for key in order:
            if buckets[key]:
                out.append(buckets[key].pop(0))
                progressed = True
        if not progressed:
            break
    return out


def catalog_looks_homogeneous(figures: list[dict[str, str]]) -> bool:
    """True when most figures are the same visual genre (e.g. K-line screenshots)."""
    if len(figures) < 4:
        return False
    kline = 0
    for f in figures:
        blob = f"{f.get('caption') or ''} {f.get('object_identity') or ''} {f.get('vision_summary') or ''}"
        if re.search(r"日线|周线|分钟|K线|均线|MACD", blob):
            kline += 1
    return (kline / max(1, len(figures))) >= 0.65


def _format_image_layer(
    pack: dict[str, Any],
    *,
    book_id: str,
    budget: int = IMAGE_BUDGET,
    avoid_ids: set[str] | None = None,
    mark_avoid: bool = True,
) -> str:
    rows = pack.get("images")
    if not isinstance(rows, list) or not rows:
        return ""
    rows = diversify_pack_images(rows)
    avoid = {str(x) for x in (avoid_ids or set()) if x} if mark_avoid else set()
    parts = [
        "【图片目录 — 先概览再选取、理解后内嵌】",
        (
            "以下仅为已理解且语义清楚的插图（含 object/vision/teaching/suitable）。"
            "多章流程：①理解各章/段组概览在教什么 → ②通览本目录看有哪些结构/对象 → "
            "③只选与本步目标语境匹配的图（优先看 suitable: 标签；对不上就跳过）→ "
            "④融合成连贯长文并粘贴 embed。"
            "宁少勿滥：语境不适用的图一律不要嵌。"
            "同一篇文章内同一张图只出现一次；跨学习步骤不要反复贴同一组图。"
            + ("标注「他步已用」的优先跳过，除非本步教学点确实非它不可。" if mark_avoid else "")
            + "禁止编造目录外的图；embed 行必须原样复制。"
        ),
    ]
    used = sum(len(p) for p in parts) + 2
    i = 0
    for img in rows:
        if not isinstance(img, dict):
            continue
        vision = img.get("vision") if isinstance(img.get("vision"), dict) else {}
        if img.get("vision_skipped") or (vision or {}).get("skipped"):
            continue
        vision_summary = str(
            img.get("vision_summary") or (vision or {}).get("summary") or ""
        ).strip()
        teaching = str(
            img.get("teaching_point") or (vision or {}).get("teaching_point") or ""
        ).strip()
        obj_id = str(
            img.get("object_identity") or (vision or {}).get("object_identity") or ""
        ).strip()
        clear = (teaching and len(teaching) >= 8) or (
            vision_summary and len(vision_summary) >= 12 and obj_id and len(obj_id) >= 2
        )
        if not clear:
            continue
        block_id = str(img.get("block_id") or img.get("id") or "").strip()
        if not block_id:
            continue
        try:
            UUID(block_id)
        except ValueError:
            continue
        caption = str(img.get("caption") or "").strip() or "教材插图"
        page_raw = img.get("page_number")
        probe = {
            "caption": caption,
            "page": str(page_raw) if page_raw is not None else "",
            "fig_num": _fig_num(caption) or "",
        }
        # Skip cover / untitled promo assets so the model cannot embed them.
        if not _figure_is_usable(probe):
            continue
        i += 1
        page = f" p.{page_raw}" if page_raw is not None else ""
        url = tutorial_image_url(book_id, block_id)
        # Prefer short pedagogical labels over multi-line English OCR captions.
        fig_title = re.sub(r"\s+", " ", str(img.get("figure_title") or "").strip())
        short_cap = obj_id or fig_title or re.sub(r"\s+", " ", caption)[:72]
        short_cap = re.sub(r"\s+", " ", short_cap).strip() or "教材插图"
        teach_bit = teaching[:140] if teaching else (vision_summary[:120] if vision_summary else "")
        suitable_list = [
            str(x).strip()
            for x in (
                img.get("suitable_contexts")
                if isinstance(img.get("suitable_contexts"), list)
                else []
            )
            if str(x).strip()
        ][:6]
        if not suitable_list and vision:
            suitable_list = [
                str(x).strip()
                for x in (vision.get("suitable_contexts") or [])
                if str(x).strip()
            ][:6]
        suitable = " | ".join(suitable_list)
        flag = " 【他步已用】" if block_id in avoid else ""
        block = (
            f"\n图{i}{page} id={block_id}{flag}\n"
            f"{short_cap}"
            + (f"\nteach: {teach_bit}" if teach_bit else "")
            + (f"\nsuitable: {suitable}" if suitable else "")
            + f"\nembed: ![{short_cap}]({url})"
        )
        if used + len(block) > budget:
            break
        parts.append(block)
        used += len(block)
    return "\n".join(parts) if len(parts) > 2 else ""


def _format_section_layer(pack: dict[str, Any], budget: int = SECTION_BUDGET) -> str:
    rows = pack.get("section_summaries")
    if not isinstance(rows, list) or not rows:
        return ""
    parts = [
        "【段组段落摘要 — 范围锚定】",
        "以下摘要来自所选章及其下属小节的段组正文预计算；用于锚定教材段落目标。",
    ]
    used = sum(len(p) for p in parts) + 2
    for s in rows:
        if not isinstance(s, dict):
            continue
        title = s.get("heading_title") or "段组"
        summary = str(s.get("summary") or "").strip()
        if not summary:
            continue
        block = f"\n《{title}》\n{summary[:350]}"
        if used + len(block) > budget:
            break
        parts.append(block)
        used += len(block)
    return "\n".join(parts) if len(parts) > 2 else ""


_JUNK_CHAPTER_TITLES = {
    "contents",
    "目录",
    "index",
    "索引",
    "references",
    "参考文献",
    "bibliography",
    "acknowledgements",
    "acknowledgment",
    "致谢",
}


def _is_junk_chapter_title(title: str) -> bool:
    t = re.sub(r"\s+", " ", (title or "").strip()).lower()
    if not t:
        return True
    if t in _JUNK_CHAPTER_TITLES:
        return True
    if t.startswith("contents ") or t.endswith(" contents"):
        return True
    return False


def _format_chapter_layer(selected: list[Any], budget: int = CHAPTER_BUDGET) -> str:
    if not isinstance(selected, list) or not selected:
        return ""
    parts = [
        "【章节段落摘要 — 含所选章及其下属小节】",
        "以下摘要来自所选章/节正文预计算（含子树小节）；用于锚定教材目标与范围。",
    ]
    used = sum(len(p) for p in parts) + 2
    # Preserve pack order (selected roots first, then descendants). Only deprioritize junk.
    ordered = sorted(
        [c for c in selected if isinstance(c, dict)],
        key=lambda c: (
            1 if _is_junk_chapter_title(str(c.get("title") or c.get("name") or "")) else 0,
            0,
        ),
    )
    with_summary = [
        c
        for c in ordered
        if str(c.get("summary") or "").strip()
        and not _is_junk_chapter_title(str(c.get("title") or c.get("name") or ""))
    ]
    n = len(with_summary)
    # Adaptive cap so chapter + many subsections all fit into the reserve.
    if n <= 6:
        body_cap = 520
    elif n <= 14:
        body_cap = 360
    else:
        body_cap = 240
    for c in ordered:
        title = c.get("title") or c.get("name") or "未命名章节"
        summary = str(c.get("summary") or "").strip()
        if not summary:
            continue
        if _is_junk_chapter_title(str(title)):
            # Keep a one-line marker only — never dump TOC pages into the reserve.
            block = f"\n《{title}》（目录/索引类，略）"
        else:
            # Give body chapters more room than front-matter.
            cap = (
                280
                if str(title).lower() in {"preface", "前言", "foreword"}
                else body_cap
            )
            block = f"\n《{title}》\n{summary[:cap]}"
        if used + len(block) > budget:
            remain = max(0, budget - used - 20)
            if remain > 40 and not _is_junk_chapter_title(str(title)):
                parts.append(block[:remain] + "…")
            break
        parts.append(block)
        used += len(block)
    return "\n".join(parts) if len(parts) > 2 else ""


def format_knowledge_reserve(
    pack: Any,
    max_chars: int = 14000,
    *,
    include_step_focus: bool = True,
    mark_avoid: bool = True,
) -> str:
    """Compact prompt block from pack / retrieve payload.

    ``include_step_focus`` / ``mark_avoid`` control the only step-varying bits so
    the caller can render a stable prefix (cacheable across steps and turns) and
    ship the volatile part separately.
    """
    if not pack or not isinstance(pack, dict):
        return ""
    book_id = str(pack.get("book_id") or "").strip()
    lines: list[str] = []
    title = pack.get("title") or pack.get("book_id") or "unknown"
    lines.append(f"教材知识储备（书：{title}）")
    lines.append(
        "约束：规划主导方向优先。"
        "所选目录节点须覆盖其下属小节概览与段组摘要；"
        "先理解章/小节要教什么，再通览图片目录（含 vision/teaching）选取不同结构/对象的图，"
        "把概览目标与图意融合成一篇连贯长文，并在引用处粘贴真实 embed。"
        "同一篇文章内同一张图只出现一次（除非确有递进对照价值）；宜多用不同图增强直观感。"
        "层序为「书级偏向 → 章+下属小节概览 → 段组摘要 → 已理解图片目录 → 实体摘要 → 代码摘录」。"
        "无 vision/teaching 的图不会出现在目录中；禁止编造图号/路径。"
    )
    step_focus = str(pack.get("_step_focus") or "").strip()
    if step_focus and include_step_focus:
        lines.append(f"本步焦点：{step_focus[:240]}")
    book_summary = str(pack.get("overview_summary") or "").strip()
    content_scope = str(pack.get("content_scope") or "").strip()
    goals = str(pack.get("goals") or "").strip()
    if book_summary or content_scope or goals:
        lines.append("【书籍偏向 — 内容范围与目标方向】")
        lines.append("说明：用于校准教材气质与覆盖面；讲解主线仍以当前学习规划/本步目标为准。")
        if book_summary:
            lines.append(f"一句话：{book_summary[:200]}")
        if content_scope:
            lines.append(f"主要内容：{content_scope[:320]}")
        if goals:
            lines.append(f"目标方向：{goals[:320]}")

    selected = pack.get("selected_chapters") or []
    if isinstance(selected, list) and selected:
        titles = [str(c.get("title") or c.get("name") or "") for c in selected if isinstance(c, dict)]
        titles = [t for t in titles if t]
        if titles:
            lines.append(f"学习范围（用户选择的目录）：{'、'.join(titles)}")
            lines.append(
                "请用下述章/段组概览锚定教学目标，再用图片目录中的图意做案例讲解并内嵌真实图片。"
            )

    # Prioritize overview + understood figures so they are not crowded out by entities.
    chapter_layer = _format_chapter_layer(selected if isinstance(selected, list) else [])
    section_layer = _format_section_layer(pack)
    avoid_raw = pack.get("_avoid_figure_ids") or pack.get("avoid_figure_ids") or []
    avoid_ids = {str(x) for x in avoid_raw if x} if isinstance(avoid_raw, (list, set, tuple)) else set()
    if isinstance(pack.get("images"), list):
        pack = dict(pack)
        pack["images"] = diversify_pack_images(pack.get("images"))
    image_layer = (
        _format_image_layer(
            pack,
            book_id=book_id,
            avoid_ids=avoid_ids,
            mark_avoid=mark_avoid,
        )
        if book_id
        else ""
    )
    code_layer = _format_code_layer(pack)
    for part in (chapter_layer, section_layer, image_layer):
        if part:
            lines.append("")
            lines.append(part)

    entity_rows = pack.get("entities")
    if not isinstance(entity_rows, list):
        entity_rows = []
    wrote = False
    has_text_summary = False
    entity_budget = max(800, max_chars - len("\n".join(lines)) - len(code_layer or "") - 200)
    entity_lines: list[str] = []
    for e in entity_rows:
        if not isinstance(e, dict):
            continue
        ent = e.get("entity") if isinstance(e.get("entity"), dict) else e
        name = ent.get("name") or e.get("name")
        if not name:
            continue
        wrote = True
        et = ent.get("entity_type") or e.get("entity_type") or "Concept"
        entity_lines.append(f"\n【{name}】({et})")
        text_summary = e.get("text_summary") or ent.get("text_summary")
        if text_summary:
            has_text_summary = True
            entity_lines.append(f"原文涉猎：{str(text_summary)[:280]}")
        desc = ent.get("description") or e.get("description")
        if desc:
            entity_lines.append(f"定义：{str(desc)[:280]}")
        units = e.get("units") or e.get("knowledge_units") or []
        if isinstance(units, list):
            for u in units[:2]:
                if isinstance(u, dict):
                    entity_lines.append(f"- {u.get('unit_type')}: {str(u.get('content') or '')[:180]}")
        if len("\n".join(entity_lines)) > entity_budget:
            break
    lines.extend(entity_lines)

    if not wrote and isinstance(pack.get("knowledge"), list):
        for k in pack["knowledge"][:12]:
            if not isinstance(k, dict):
                continue
            ent = k.get("entity") or {}
            if not isinstance(ent, dict) or not ent.get("name"):
                continue
            wrote = True
            lines.append(f"\n【{ent['name']}】({ent.get('entity_type') or 'Concept'})")
            if k.get("text_summary"):
                has_text_summary = True
                lines.append(f"原文涉猎：{str(k['text_summary'])[:280]}")
            if ent.get("description"):
                lines.append(f"定义：{str(ent['description'])[:280]}")
            if len("\n".join(lines)) > max_chars:
                break

    if pack.get("answer") and isinstance(pack["answer"], dict) and pack["answer"].get("summary"):
        lines.append(f"\n检索摘要：{pack['answer']['summary']}")

    has_knowledge = bool(entity_rows) or (
        isinstance(pack.get("knowledge"), list) and bool(pack.get("knowledge"))
    )
    has_overview_layers = bool(
        chapter_layer or section_layer or image_layer or book_summary
    )
    if not has_knowledge and not has_overview_layers and not code_layer:
        return "教材覆盖不足：未检索到可用知识实体。请缩小主题或先在 BookGraph 完成抽取。"

    if code_layer:
        lines.append("")
        lines.append(code_layer)

    text = "\n".join(lines)
    if len(text) > max_chars:
        return text[:max_chars] + "\n…(已截断)"
    return text


def book_reserve_prompt_block(reserve: str) -> str:
    text = (reserve or "").strip()
    if not text:
        return ""
    return f"\n\n===== TEXTBOOK KNOWLEDGE RESERVE =====\n{text}\n===== END RESERVE =====\n"


def format_reserve_volatile(
    pack: Any,
    avoid_ids: set[str] | None = None,
) -> str:
    """Step-varying reserve bits (focus + already-used figures).

    Kept out of the stable block so the large reserve prefix stays byte-identical
    across steps and turns, which is what enables provider prefix caching.
    """
    if not isinstance(pack, dict):
        return ""
    lines: list[str] = []
    step_focus = str(pack.get("_step_focus") or "").strip()
    if step_focus:
        lines.append(f"本步焦点：{step_focus[:240]}")

    avoid = {str(x).lower() for x in (avoid_ids or set()) if x}
    rows = pack.get("images")
    if avoid and isinstance(rows, list):
        labels: list[str] = []
        for img in rows:
            if not isinstance(img, dict):
                continue
            bid = str(img.get("block_id") or img.get("id") or "").strip().lower()
            if bid not in avoid:
                continue
            caption = str(img.get("caption") or "").strip()
            num = _fig_num(caption) or ""
            label = f"图{num}" if num else bid[:8]
            if label not in labels:
                labels.append(label)
        if labels:
            lines.append(
                "他步已用图（优先跳过，除非本步教学点非它不可）："
                + "、".join(labels[:20])
            )

    if not lines:
        return ""
    return "【本步补充 — 易变】\n" + "\n".join(lines) + "\n"
