"""Cross-step teaching contracts: per-step behavior drafts → integrate → step prompts.

Figure flow:
  1) parallel drafts pick figure_candidates (real catalog block_ids)
  2) integrate assigns ownership (primary vs callback) across steps
  3) code ledger enforces one primary owner per figure
  4) step article gen reads figures_assigned from the contract
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

from app import llm as llm_mod

_log = logging.getLogger(__name__)


def _clean_str_list(raw: Any, *, limit: int = 8, item_len: int = 80) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for x in raw:
        s = str(x or "").strip()
        if not s:
            continue
        out.append(s[:item_len])
        if len(out) >= limit:
            break
    return out


_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)


def format_figure_catalog_for_draft(
    figures: list[dict[str, Any]] | None,
    *,
    limit: int = 40,
) -> str:
    """Compact catalog so draft/integrate can pick real block_ids."""
    if not figures:
        return ""
    lines = [
        "【教材插图目录 — 粗草稿请直接点选 block_id】",
        "每步选 0–3 张最贴合本步主线的图；宁缺毋滥；只许用下列 id。"
        "看 teach/object/suitable，不要按页码凑数。",
    ]
    n = 0
    for fig in figures:
        if not isinstance(fig, dict):
            continue
        bid = str(fig.get("block_id") or "").strip()
        if not bid or not _UUID_RE.fullmatch(bid):
            continue
        if str(fig.get("usable") or "1") == "0":
            continue
        num = str(fig.get("fig_num") or "").strip()
        cap = re.sub(
            r"\s+",
            " ",
            str(fig.get("caption") or fig.get("object_identity") or "教材插图"),
        ).strip()[:72]
        teach = re.sub(r"\s+", " ", str(fig.get("teaching_point") or "")).strip()[:100]
        obj = re.sub(r"\s+", " ", str(fig.get("object_identity") or "")).strip()[:72]
        suitable = re.sub(r"\s+", " ", str(fig.get("suitable_contexts") or "")).strip()[:80]
        label = f"图{num} " if num else ""
        lines.append(f"- id={bid}")
        lines.append(f"  {label}{cap}")
        if obj:
            lines.append(f"  object: {obj}")
        if teach:
            lines.append(f"  teach: {teach}")
        if suitable:
            lines.append(f"  suitable: {suitable}")
        n += 1
        if n >= limit:
            break
    return "\n".join(lines) if n else ""


def _clean_figure_candidates(
    raw: Any,
    *,
    catalog_by_id: dict[str, dict[str, Any]],
    limit: int = 3,
) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        bid = str(item.get("block_id") or item.get("id") or "").strip()
        if bid.lower() in seen:
            continue
        fig = catalog_by_id.get(bid.lower())
        if not fig and bid:
            # Allow fig_num hint resolve
            hint = str(item.get("fig_num") or item.get("caption") or "").strip()
            if hint:
                for fid, f in catalog_by_id.items():
                    num = str(f.get("fig_num") or "")
                    cap = str(f.get("caption") or "")
                    if hint == num or hint in cap or (num and num in hint):
                        bid = str(f.get("block_id") or fid)
                        fig = f
                        break
        if not fig:
            continue
        bid = str(fig.get("block_id") or bid).strip()
        if not bid or bid.lower() in seen:
            continue
        seen.add(bid.lower())
        try:
            pri = int(item.get("priority") or len(out) + 1)
        except (TypeError, ValueError):
            pri = len(out) + 1
        out.append(
            {
                "block_id": bid,
                "fig_num": str(fig.get("fig_num") or item.get("fig_num") or "")[:20],
                "caption": str(fig.get("caption") or "")[:100],
                "why": str(item.get("why") or item.get("reason") or "")[:160],
                "priority": max(1, min(9, pri)),
            }
        )
        if len(out) >= limit:
            break
    return out


def _clean_figures_assigned(
    raw: Any,
    *,
    catalog_by_id: dict[str, dict[str, Any]],
    limit: int = 4,
) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        bid = str(item.get("block_id") or item.get("id") or "").strip()
        fig = catalog_by_id.get(bid.lower()) if bid else None
        if not fig:
            continue
        bid = str(fig.get("block_id") or bid)
        if bid.lower() in seen:
            continue
        seen.add(bid.lower())
        mode = str(item.get("mode") or "primary").strip().lower()
        if mode not in {"primary", "callback"}:
            mode = "primary"
        try:
            from_step = int(item.get("from_step")) if item.get("from_step") is not None else None
        except (TypeError, ValueError):
            from_step = None
        out.append(
            {
                "block_id": bid,
                "fig_num": str(fig.get("fig_num") or "")[:20],
                "caption": str(fig.get("caption") or "")[:100],
                "mode": mode,
                "from_step": from_step,
                "why": str(item.get("why") or "")[:160],
                "object": str(fig.get("object_identity") or "")[:120],
                "teaching": str(fig.get("teaching_point") or "")[:160],
                "embed": str(fig.get("embed") or ""),
                "url": str(fig.get("url") or ""),
            }
        )
        if len(out) >= limit:
            break
    return out


def normalize_drafts(
    raw: Any,
    steps: list[dict[str, Any]],
    *,
    catalog_by_id: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    rows = raw.get("drafts") if isinstance(raw, dict) else None
    if not isinstance(rows, list):
        rows = raw if isinstance(raw, list) else []
    by_idx: dict[int, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        try:
            idx = int(row.get("step_index", -1))
        except (TypeError, ValueError):
            continue
        if idx < 0:
            continue
        by_idx[idx] = row

    cat = catalog_by_id or {}
    drafts: list[dict[str, Any]] = []
    for i, step in enumerate(steps):
        src = by_idx.get(i) or {}
        title = str(src.get("title") or step.get("title") or f"Step {i + 1}").strip()
        drafts.append(
            {
                "step_index": i,
                "title": title[:80],
                "main_line": str(src.get("main_line") or step.get("description") or "")[:220],
                "must_teach": _clean_str_list(src.get("must_teach"), limit=6),
                "mention_only": _clean_str_list(src.get("mention_only"), limit=6),
                "example_hooks": _clean_str_list(src.get("example_hooks"), limit=5),
                "figure_intent": _clean_str_list(src.get("figure_intent"), limit=5),
                "figure_candidates": _clean_figure_candidates(
                    src.get("figure_candidates"), catalog_by_id=cat, limit=3
                ),
                "overlap_risks": _clean_str_list(src.get("overlap_risks"), limit=5),
            }
        )
    return drafts


def enforce_figure_allocation(
    contracts: list[dict[str, Any]],
    drafts: list[dict[str, Any]],
    *,
    catalog_by_id: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """One primary owner per figure; later claimants become callback or drop."""
    # Seed from integrate output, else draft candidates.
    claims: list[tuple[int, dict[str, Any], str]] = []
    for c in contracts:
        idx = int(c.get("step_index", 0))
        assigned = c.get("figures_assigned") or []
        if assigned:
            for a in assigned:
                if isinstance(a, dict) and a.get("block_id"):
                    claims.append((idx, a, str(a.get("mode") or "primary")))
        else:
            draft = next((d for d in drafts if int(d.get("step_index", -1)) == idx), None)
            for a in (draft or {}).get("figure_candidates") or []:
                if isinstance(a, dict) and a.get("block_id"):
                    claims.append((idx, {**a, "mode": "primary"}, "primary"))

    primary_owner: dict[str, int] = {}
    # Earlier step wins primary; stable by priority then claim order.
    ranked = sorted(
        claims,
        key=lambda t: (
            0 if t[2] == "primary" else 1,
            t[0],
            int((t[1] or {}).get("priority") or 9),
        ),
    )
    for idx, item, mode in ranked:
        bid = str(item.get("block_id") or "").lower()
        if not bid or bid not in catalog_by_id:
            continue
        if mode == "primary" and bid not in primary_owner:
            primary_owner[bid] = idx

    # Rebuild per-step assignments
    by_step: dict[int, list[dict[str, Any]]] = {int(c["step_index"]): [] for c in contracts}
    seen_per_step: dict[int, set[str]] = {int(c["step_index"]): set() for c in contracts}

    def _append(idx: int, bid: str, mode: str, why: str, from_step: int | None) -> None:
        fig = catalog_by_id.get(bid.lower())
        if not fig:
            return
        bucket = by_step.setdefault(idx, [])
        seen = seen_per_step.setdefault(idx, set())
        if bid.lower() in seen or len(bucket) >= 4:
            return
        seen.add(bid.lower())
        bucket.append(
            {
                "block_id": str(fig.get("block_id") or bid),
                "fig_num": str(fig.get("fig_num") or "")[:20],
                "caption": str(fig.get("caption") or "")[:100],
                "mode": mode,
                "from_step": from_step,
                "why": (why or "")[:160],
                "object": str(fig.get("object_identity") or "")[:120],
                "teaching": str(fig.get("teaching_point") or "")[:160],
                "embed": str(fig.get("embed") or ""),
                "url": str(fig.get("url") or ""),
            }
        )

    # First pass: honor primary owners
    for bid, owner in primary_owner.items():
        # Find why from owner's claim
        why = ""
        for idx, item, mode in claims:
            if idx == owner and str(item.get("block_id") or "").lower() == bid and mode == "primary":
                why = str(item.get("why") or "")
                break
        _append(owner, bid, "primary", why or "draft/integrate primary", None)

    # Second pass: non-owners who claimed → callback to owner (only if they asked / integrate said callback)
    for idx, item, mode in claims:
        bid = str(item.get("block_id") or "").lower()
        if not bid or bid not in primary_owner:
            continue
        owner = primary_owner[bid]
        if idx == owner:
            continue
        # Later claimants may keep one callback (explicit callback preferred).
        existing = by_step.get(idx) or []
        if any(str(x.get("mode")) == "callback" for x in existing):
            continue
        # Skip silent primary collisions that look like weak padding (no why).
        why = str(item.get("why") or "").strip()
        if mode != "callback" and len(why) < 4:
            continue
        _append(
            idx,
            bid,
            "callback",
            why or "承接前序同图，只补新角度",
            owner,
        )

    ledger = [
        {
            "block_id": catalog_by_id[bid].get("block_id") or bid,
            "fig_num": str(catalog_by_id[bid].get("fig_num") or "")[:20],
            "caption": str(catalog_by_id[bid].get("caption") or "")[:100],
            "primary_step": owner,
        }
        for bid, owner in sorted(primary_owner.items(), key=lambda kv: (kv[1], kv[0]))
    ]

    for c in contracts:
        idx = int(c["step_index"])
        c["figures_assigned"] = by_step.get(idx) or []
    return contracts, ledger


def normalize_contracts(
    raw: Any,
    drafts: list[dict[str, Any]],
    steps: list[dict[str, Any]],
    *,
    catalog_by_id: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    rows = raw.get("steps") if isinstance(raw, dict) else None
    if not isinstance(rows, list):
        rows = []
    by_idx: dict[int, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        try:
            idx = int(row.get("step_index", -1))
        except (TypeError, ValueError):
            continue
        if idx < 0:
            continue
        by_idx[idx] = row

    cat = catalog_by_id or {}
    contracts: list[dict[str, Any]] = []
    for i, draft in enumerate(drafts):
        src = by_idx.get(i) or {}
        step = steps[i] if i < len(steps) else {}
        assigned = _clean_figures_assigned(
            src.get("figures_assigned"), catalog_by_id=cat, limit=4
        )
        if not assigned and draft.get("figure_candidates"):
            # Fallback before enforce: treat candidates as primary claims
            assigned = [
                {
                    **c,
                    "mode": "primary",
                    "from_step": None,
                    "object": "",
                    "teaching": "",
                    "embed": "",
                    "url": "",
                }
                for c in (draft.get("figure_candidates") or [])[:3]
            ]
        contracts.append(
            {
                "step_index": i,
                "title": str(src.get("title") or draft.get("title") or step.get("title") or "")[
                    :80
                ],
                "role": str(src.get("role") or draft.get("main_line") or "")[:240],
                "must_teach": _clean_str_list(
                    src.get("must_teach") or draft.get("must_teach"), limit=6
                ),
                "mention_only": _clean_str_list(
                    src.get("mention_only") or draft.get("mention_only"), limit=6
                ),
                "do_not_reteach": _clean_str_list(src.get("do_not_reteach"), limit=8),
                "handoff_from_prev": str(src.get("handoff_from_prev") or "")[:180],
                "example_hooks": _clean_str_list(
                    src.get("example_hooks") or draft.get("example_hooks"), limit=5
                ),
                "figure_intent": _clean_str_list(
                    src.get("figure_intent") or draft.get("figure_intent"), limit=5
                ),
                "figures_assigned": assigned,
            }
        )

    shared = []
    raw_shared = raw.get("shared_terms") if isinstance(raw, dict) else None
    if isinstance(raw_shared, list):
        for t in raw_shared[:12]:
            if not isinstance(t, dict):
                continue
            term = str(t.get("term") or "").strip()
            if not term:
                continue
            try:
                owner = int(t.get("definition_owner_step", 0))
            except (TypeError, ValueError):
                owner = 0
            shared.append(
                {
                    "term": term[:60],
                    "definition_owner_step": max(0, owner),
                    "gloss": str(t.get("gloss") or "")[:120],
                }
            )

    contracts, ledger = enforce_figure_allocation(
        contracts, drafts, catalog_by_id=cat
    )

    return {
        "version": 2,
        "drafts": drafts,
        "steps": contracts,
        "shared_terms": shared,
        "figure_ledger": ledger,
    }


async def _draft_one_step(
    *,
    llm: Any,
    topic: str,
    step_index: int,
    step: dict[str, Any],
    sibling_lines: str,
    reserve_clip: str,
    figure_catalog: str,
    lang_name: str,
) -> dict[str, Any]:
    """One step's behavior draft (safe to run in parallel)."""
    title = str(step.get("title") or f"Step {step_index + 1}").strip()
    desc = str(step.get("description") or "").strip()[:200]
    fig_rule = (
        "Also pick 0–3 figures from the catalog by block_id (figure_candidates). "
        "Match teach/object to THIS step's must_teach; empty is better than a weak pick."
        if figure_catalog
        else "No figure catalog — leave figure_candidates empty."
    )
    parsed = await llm.chat_json(
        [
            {
                "role": "system",
                "content": (
                    f"You are a curriculum designer writing in {lang_name}. "
                    "Return JSON only. Draft teaching behavior for ONE step — "
                    "not the full article."
                ),
            },
            {
                "role": "user",
                "content": f"""Topic: "{topic}"

Full plan (for overlap awareness only):
{sibling_lines}

THIS step (draft only this one):
step_index={step_index}
title={title}
description={desc}

Textbook grounding (chapter overviews / section summaries — scope anchors):
{reserve_clip or "(none)"}

{figure_catalog or ""}

Focus on HOW this step will teach, not long prose.
{fig_rule}
JSON (single draft object):
{{
  "step_index": {step_index},
  "title": "...",
  "main_line": "one-sentence teaching spine",
  "must_teach": ["concrete points this step owns"],
  "mention_only": ["related ideas only name-drop / link back"],
  "example_hooks": ["example / scenario types"],
  "figure_intent": ["what kind of figure meaning to seek"],
  "figure_candidates": [
    {{"block_id":"<uuid from catalog>","fig_num":"1-1","why":"how it serves must_teach","priority":1}}
  ],
  "overlap_risks": ["topics likely duplicated with other steps"]
}}
Use the given step title. Keep lists short (≤6 items). Only catalog block_ids.""",
            },
        ],
        temperature=0.35,
        max_tokens=2200,
        # Drafts are structural extraction (bullet lists per step) and run 10x in
        # parallel; the reasoning model is reserved for the integrate pass.
    )
    if isinstance(parsed, dict) and "drafts" in parsed:
        return parsed
    if isinstance(parsed, dict):
        parsed.setdefault("step_index", step_index)
        parsed.setdefault("title", title)
        return {"drafts": [parsed]}
    return {"drafts": []}


async def build_teaching_orchestration(
    *,
    llm: Any,
    topic: str,
    steps: list[dict[str, Any]],
    reserve_block: str,
    lang_name: str,
    figures: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    """Two-round: parallel per-step drafts (with figure picks) → integrate + allocate figures."""
    if len(steps) < 2:
        return None

    plan_steps = steps[:10]
    step_lines = [
        f"{i}. {s.get('title') or 'untitled'} — {str(s.get('description') or '')[:160]}"
        for i, s in enumerate(plan_steps)
    ]
    steps_blob = "\n".join(step_lines)
    # Smaller clip per parallel call to limit token fan-out.
    reserve_clip = (reserve_block or "")[:4500]
    figure_catalog = format_figure_catalog_for_draft(figures, limit=36)
    catalog_by_id = {
        str(f.get("block_id") or "").lower(): f
        for f in (figures or [])
        if isinstance(f, dict) and f.get("block_id")
    }

    draft_results = await asyncio.gather(
        *[
            _draft_one_step(
                llm=llm,
                topic=topic,
                step_index=i,
                step=s,
                sibling_lines=steps_blob,
                reserve_clip=reserve_clip,
                figure_catalog=figure_catalog,
                lang_name=lang_name,
            )
            for i, s in enumerate(plan_steps)
        ],
        return_exceptions=True,
    )

    merged_rows: list[dict[str, Any]] = []
    for i, result in enumerate(draft_results):
        if isinstance(result, Exception):
            # Fallback skeleton so integrate still sees every step.
            s = plan_steps[i]
            merged_rows.append(
                {
                    "step_index": i,
                    "title": str(s.get("title") or f"Step {i + 1}")[:80],
                    "main_line": str(s.get("description") or "")[:220],
                    "must_teach": [],
                    "mention_only": [],
                    "example_hooks": [],
                    "figure_intent": [],
                    "figure_candidates": [],
                    "overlap_risks": [],
                }
            )
            continue
        rows = result.get("drafts") if isinstance(result, dict) else None
        if isinstance(rows, list) and rows:
            first = rows[0] if isinstance(rows[0], dict) else {}
            first["step_index"] = i
            merged_rows.append(first)
        elif isinstance(result, dict):
            result["step_index"] = i
            merged_rows.append(result)

    drafts = normalize_drafts(
        {"drafts": merged_rows}, plan_steps, catalog_by_id=catalog_by_id
    )
    if not drafts:
        return None

    drafts_json = json.dumps(drafts, ensure_ascii=False)
    # Integrate still needs a slightly richer overview context.
    reserve_clip = (reserve_block or "")[:6500]
    try:
        integrate_parsed = await _integrate_contracts(
            llm=llm,
            topic=topic,
            drafts_json=drafts_json,
            reserve_clip=reserve_clip,
            figure_catalog=figure_catalog,
            lang_name=lang_name,
        )
    except Exception as exc:  # noqa: BLE001
        _log.warning("teaching contract integrate failed (%s); using drafts", exc)
        return normalize_contracts(
            {"steps": merged_rows}, steps[:10], catalog_by_id=catalog_by_id
        )
    contracts = normalize_contracts(
        integrate_parsed, drafts, steps[:10], catalog_by_id=catalog_by_id
    )
    if not contracts:
        # Degrade: keep the parallel drafts + code-level figure enforcement so
        # step generation still gets an anti-repeat contract.
        _log.warning("teaching contract integrate produced nothing; using drafts")
        contracts = normalize_contracts(
            {"steps": merged_rows}, steps[:10], catalog_by_id=catalog_by_id
        )
    return contracts


async def _integrate_contracts(
    *,
    llm: Any,
    topic: str,
    drafts_json: str,
    reserve_clip: str,
    figure_catalog: str,
    lang_name: str,
) -> dict[str, Any]:
    return await llm.chat_json(
        [
            {
                "role": "system",
                "content": (
                    f"You are a senior editor integrating a multi-step syllabus in {lang_name}. "
                    "Return JSON only. Resolve overlaps so later steps do not reteach earlier ones. "
                    "Also allocate textbook figures: each figure has at most one primary owner step."
                ),
            },
            {
                "role": "user",
                "content": f"""Topic: "{topic}"

Per-step behavior drafts (include figure_candidates):
{drafts_json}

Chapter/section overviews remain necessary context for scope:
{reserve_clip or "(none)"}

{figure_catalog or "(no figure catalog)"}

Integrate into a teaching contract for the whole path:
1) Assign exclusive ownership for overlapping must_teach points (earlier step usually owns foundation).
2) Later steps: put owned-elsewhere items into do_not_reteach; keep only a brief handoff.
3) Unify shared_terms with a single definition_owner_step.
4) FIGURE ALLOCATION (验收分配):
   - From each step's figure_candidates, assign figures_assigned.
   - mode=primary: this step introduces & fully explains the figure (only ONE primary owner per block_id; earlier step wins on conflict).
   - mode=callback: later step reuses the same figure — must re-embed it with one-sentence 承接前文 + new angle only (never text-only "见图X"); put from_step=primary owner; at most one callback figure per step.
   - Drop weak / off-topic candidates. Prefer unused figures for later steps over recloning 图1-1.
5) Preserve each step's distinct role / example_hooks / figure_intent.

OUTPUT BUDGET (hard): terse JSON, no prose. Every string ≤ 20 Chinese characters.
must_teach ≤ 4 items, mention_only ≤ 3, do_not_reteach ≤ 3, example_hooks ≤ 3,
figure_intent ≤ 2, figures_assigned ≤ 3. role ≤ 40 chars. Omit empty arrays.

JSON:
{{
  "shared_terms":[{{"term":"...","definition_owner_step":0,"gloss":"..."}}],
  "steps":[
    {{
      "step_index":0,
      "title":"...",
      "role":"revised responsibility after integration",
      "must_teach":["..."],
      "mention_only":["..."],
      "do_not_reteach":["owned by earlier steps — only cite"],
      "handoff_from_prev":"what to assume already known",
      "example_hooks":["..."],
      "figure_intent":["..."],
      "figures_assigned":[
        {{"block_id":"<uuid>","mode":"primary","why":"..."}},
        {{"block_id":"<uuid>","mode":"callback","from_step":0,"why":"只补新角度"}}
      ]
    }}
  ]
}}
Cover every step index. Only catalog block_ids.""",
            },
        ],
        temperature=0.25,
        max_tokens=6000,
        # Fast model on purpose: this is a structured allocation task, not prose.
        # The reasoning model took ~118s and produced *fewer* constraints than the
        # fast model (do_not_reteach 2 vs 13, no callbacks, over-budget strings),
        # so it bought latency without quality here.
        model=None,
    )


def _format_one_contract_brief(step: dict[str, Any], *, label: str) -> list[str]:
    """Compact multi-line brief for one step contract / draft."""
    title = str(step.get("title") or label)
    role = str(step.get("role") or step.get("main_line") or "").strip()
    lines = [f"{label}《{title}》"]
    if role:
        lines.append(f"  职责/主线：{role[:180]}")
    must = step.get("must_teach") or []
    if must:
        lines.append("  必讲：" + "；".join(str(x) for x in must[:6]))
    mention = step.get("mention_only") or []
    if mention:
        lines.append("  点到：" + "；".join(str(x) for x in mention[:5]))
    skip = step.get("do_not_reteach") or []
    if skip:
        lines.append("  不重讲：" + "；".join(str(x) for x in skip[:6]))
    hooks = step.get("example_hooks") or []
    if hooks:
        lines.append("  例子：" + "；".join(str(x) for x in hooks[:4]))
    figs = step.get("figure_intent") or []
    if figs:
        lines.append("  选图意向：" + "；".join(str(x) for x in figs[:4]))
    assigned = step.get("figures_assigned") or []
    if isinstance(assigned, list) and assigned:
        bits = []
        for a in assigned[:4]:
            if not isinstance(a, dict):
                continue
            mode = a.get("mode") or "primary"
            num = a.get("fig_num") or ""
            cap = (a.get("caption") or "")[:40]
            label_f = f"图{num}" if num else cap or str(a.get("block_id") or "")[:8]
            if mode == "callback":
                fs = a.get("from_step")
                bits.append(f"{label_f}(回引S{int(fs)+1 if fs is not None else '?'})")
            else:
                bits.append(f"{label_f}(主讲)")
        if bits:
            lines.append("  分配插图：" + "；".join(bits))
    # draft candidates if no assigned yet
    cands = step.get("figure_candidates") or []
    if (not assigned) and isinstance(cands, list) and cands:
        bits = []
        for a in cands[:3]:
            if isinstance(a, dict):
                bits.append(str(a.get("fig_num") or a.get("caption") or a.get("block_id") or "")[:40])
        if bits:
            lines.append("  候选图：" + "；".join(bits))
    handoff = str(step.get("handoff_from_prev") or "").strip()
    if handoff:
        lines.append(f"  承接：{handoff[:140]}")
    return lines


def format_contract_for_step(
    orchestration: dict[str, Any] | None,
    *,
    step_index: int,
) -> str:
    """Prompt block for one step: own contract + ALL prior step contracts (full briefs)."""
    if not isinstance(orchestration, dict):
        return ""
    steps = orchestration.get("steps")
    if not isinstance(steps, list) or not steps:
        return ""

    by_idx: dict[int, dict[str, Any]] = {}
    for i, s in enumerate(steps):
        if not isinstance(s, dict):
            continue
        try:
            idx = int(s.get("step_index", i))
        except (TypeError, ValueError):
            idx = i
        by_idx[idx] = s

    cur = by_idx.get(step_index)
    if not isinstance(cur, dict):
        return ""

    # Prefer integrated contracts; fall back to raw drafts if needed.
    draft_by_idx: dict[int, dict[str, Any]] = {}
    raw_drafts = orchestration.get("drafts")
    if isinstance(raw_drafts, list):
        for i, d in enumerate(raw_drafts):
            if not isinstance(d, dict):
                continue
            try:
                idx = int(d.get("step_index", i))
            except (TypeError, ValueError):
                idx = i
            draft_by_idx[idx] = d

    lines = [
        "【跨步教学契约 — 防体系重复】",
        "后文必须遵守：前面各步教学稿已定职责；已主讲内容只引用/衔接，禁止换例子重开炉灶。",
        "插图以「验收分配」为准：primary 本步主讲；callback 必须再次嵌入原图（一句承接+新角度），禁止只口头提图号不放图；他步独占且未分配给本步的图勿新开讲。",
    ]

    # Full prior step contracts (S1..S{n-1}) — required context for this step.
    prior_blocks: list[str] = []
    for i in range(0, step_index):
        prev = by_idx.get(i) or draft_by_idx.get(i)
        if not isinstance(prev, dict):
            continue
        prior_blocks.extend(_format_one_contract_brief(prev, label=f"S{i + 1}"))
    if prior_blocks:
        lines.append("前序全部步骤教学稿（默认已知，勿重复展开）：")
        lines.extend(prior_blocks)
    else:
        lines.append("前序步骤教学稿：无（本步为第 1 步）")

    lines.append("本步教学稿（必须执行）：")
    lines.extend(_format_one_contract_brief(cur, label=f"S{step_index + 1}"))

    assigned = cur.get("figures_assigned") or []
    if isinstance(assigned, list) and assigned:
        lines.append(
            "本步分配插图（必须嵌入 markdown 图，不可只写「见图X」；callback 也要再贴一次图）："
        )
        for a in assigned[:4]:
            if not isinstance(a, dict):
                continue
            mode = a.get("mode") or "primary"
            num = a.get("fig_num") or ""
            cap = (a.get("caption") or "")[:60]
            why = (a.get("why") or "")[:100]
            bid = a.get("block_id") or ""
            embed = a.get("embed") or ""
            head = f"- [{mode}] 图{num} {cap}".strip() if num else f"- [{mode}] {cap}"
            lines.append(head)
            lines.append(f"  id={bid}")
            if why:
                lines.append(f"  why: {why}")
            if mode == "callback" and a.get("from_step") is not None:
                lines.append(
                    f"  回引自 S{int(a['from_step']) + 1} — 先一句「承接前文图…」，"
                    f"紧接着再次粘贴 embed 把图放出来，再只写本步新角度；"
                    f"禁止重讲图中基础结构，也禁止只提图号不放图"
                )
            if embed:
                lines.append(f"  embed: {embed}")

    ledger = orchestration.get("figure_ledger") or []
    if isinstance(ledger, list) and ledger:
        lines.append("全路径插图主讲归属（他步独占勿新开讲）：")
        for row in ledger[:20]:
            if not isinstance(row, dict):
                continue
            owner = int(row.get("primary_step") or 0)
            if owner == step_index:
                continue
            num = row.get("fig_num") or ""
            cap = (row.get("caption") or "")[:50]
            lines.append(f"- S{owner + 1} 主讲：图{num} {cap}".strip())

    # Explicit anti-repeat checklist derived from priors + current do_not_reteach
    prior_owned: list[str] = []
    for i in range(0, step_index):
        prev = by_idx.get(i) or draft_by_idx.get(i)
        if not isinstance(prev, dict):
            continue
        title = str(prev.get("title") or f"Step {i + 1}")
        for p in prev.get("must_teach") or []:
            prior_owned.append(f"[S{i + 1}《{title}》] {p}")
    skip = list(cur.get("do_not_reteach") or [])
    if prior_owned or skip:
        lines.append("禁止重讲清单（只可一句引用）：")
        for p in (skip + prior_owned)[:18]:
            lines.append(f"- {p}")

    shared = orchestration.get("shared_terms") or []
    if isinstance(shared, list) and shared:
        bits = []
        for t in shared[:8]:
            if not isinstance(t, dict):
                continue
            term = t.get("term")
            if not term:
                continue
            owner = t.get("definition_owner_step", 0)
            gloss = t.get("gloss") or ""
            bits.append(f"{term}(定义归属S{int(owner) + 1}{(':' + gloss) if gloss else ''})")
        if bits:
            lines.append("统一术语：" + "；".join(bits))

    return "\n".join(lines)


def assigned_figures_for_step(
    orchestration: dict[str, Any] | None,
    *,
    step_index: int,
) -> list[dict[str, Any]]:
    if not isinstance(orchestration, dict):
        return []
    for s in orchestration.get("steps") or []:
        if not isinstance(s, dict):
            continue
        try:
            idx = int(s.get("step_index", -1))
        except (TypeError, ValueError):
            continue
        if idx == step_index:
            rows = s.get("figures_assigned") or []
            return [r for r in rows if isinstance(r, dict) and r.get("block_id")]
    return []


def peer_primary_figure_ids(
    orchestration: dict[str, Any] | None,
    *,
    step_index: int,
) -> set[str]:
    """Figures whose primary owner is another step — avoid unless this step has callback."""
    if not isinstance(orchestration, dict):
        return set()
    owned: set[str] = set()
    my_callback: set[str] = set()
    for s in orchestration.get("steps") or []:
        if not isinstance(s, dict):
            continue
        try:
            idx = int(s.get("step_index", -1))
        except (TypeError, ValueError):
            continue
        for a in s.get("figures_assigned") or []:
            if not isinstance(a, dict):
                continue
            bid = str(a.get("block_id") or "").lower()
            if not bid:
                continue
            mode = str(a.get("mode") or "primary")
            if idx == step_index and mode == "callback":
                my_callback.add(bid)
            if idx != step_index and mode == "primary":
                owned.add(bid)
    # ledger fallback
    for row in orchestration.get("figure_ledger") or []:
        if not isinstance(row, dict):
            continue
        try:
            owner = int(row.get("primary_step", -1))
        except (TypeError, ValueError):
            continue
        bid = str(row.get("block_id") or "").lower()
        if bid and owner != step_index:
            owned.add(bid)
    return owned - my_callback


def prior_covered_titles(orchestration: dict[str, Any] | None, *, step_index: int) -> list[str]:
    if not isinstance(orchestration, dict):
        return []
    steps = orchestration.get("steps") or []
    out: list[str] = []
    for s in steps:
        if not isinstance(s, dict):
            continue
        try:
            idx = int(s.get("step_index", -1))
        except (TypeError, ValueError):
            continue
        if 0 <= idx < step_index:
            for p in s.get("must_teach") or []:
                out.append(str(p))
    return out[:20]


__all__ = [
    "assigned_figures_for_step",
    "build_teaching_orchestration",
    "enforce_figure_allocation",
    "format_contract_for_step",
    "format_figure_catalog_for_draft",
    "normalize_contracts",
    "normalize_drafts",
    "peer_primary_figure_ids",
    "prior_covered_titles",
]
