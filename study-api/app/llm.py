"""Shared OpenAI-compatible chat helpers (DeepSeek / OpenAI)."""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any

import httpx
from fastapi import HTTPException

_log = logging.getLogger(__name__)

OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
OPENAI_BASE_URL = (
    os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
).rstrip("/")
OPENAI_MODEL = os.environ.get("OPENAI_MODEL") or "gpt-4o-mini"
# Reasoning-tier model used for planning / integration / figure selection.
MODEL_REASON = os.environ.get("OPENAI_MODEL_REASON") or "deepseek-v4-pro"

# Retry ceiling for chat_json when the model truncates output.
MAX_TOKENS_CEILING = 16000

# Most recent upstream usage payload (prompt cache hit/miss, tokens).
LAST_USAGE: dict[str, Any] = {}


class AIOutputTruncated(Exception):
    """Model stopped because it hit the max_tokens budget."""

    def __init__(
        self,
        partial: str,
        *,
        tokens: int = 0,
        model: str = "",
    ) -> None:
        super().__init__(f"AI output truncated at max_tokens={tokens} (model={model})")
        self.partial = partial or ""
        self.tokens = tokens
        self.model = model


def require_key() -> None:
    if not OPENAI_API_KEY:
        raise HTTPException(status_code=503, detail="OPENAI_API_KEY 未配置")


def _record_usage(body: dict[str, Any], model: str) -> None:
    usage = body.get("usage") if isinstance(body, dict) else None
    if not isinstance(usage, dict):
        return
    LAST_USAGE.clear()
    LAST_USAGE.update(usage)
    LAST_USAGE["model"] = body.get("model") or model
    _log.info(
        "ai usage model=%s prompt=%s cache_hit=%s cache_miss=%s completion=%s",
        LAST_USAGE.get("model"),
        usage.get("prompt_tokens"),
        usage.get("prompt_cache_hit_tokens"),
        usage.get("prompt_cache_miss_tokens"),
        usage.get("completion_tokens"),
    )


async def chat(
    messages: list[dict[str, str]],
    *,
    temperature: float = 0.7,
    max_tokens: int = 2000,
    json_mode: bool = False,
    model: str | None = None,
) -> str:
    require_key()
    payload: dict[str, Any] = {
        "model": model or OPENAI_MODEL,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}
    headers = {
        "Authorization": f"Bearer {OPENAI_API_KEY}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=180.0) as client:
        res = await client.post(
            f"{OPENAI_BASE_URL}/chat/completions",
            headers=headers,
            json=payload,
        )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502, detail=f"AI upstream {res.status_code}: {res.text[:400]}"
        )
    body = res.json()
    _record_usage(body if isinstance(body, dict) else {}, payload["model"])
    choice = ((body.get("choices") or [{}])[0]) or {}
    content = (choice.get("message") or {}).get("content") or ""
    if choice.get("finish_reason") == "length":
        # Distinguish "budget exhausted" (retryable with a bigger ceiling) from
        # an upstream failure. Reasoning models may burn the whole budget on
        # hidden reasoning and return empty content here.
        raise AIOutputTruncated(content, tokens=max_tokens, model=payload["model"])
    if not content:
        raise HTTPException(status_code=502, detail="AI 返回空内容")
    return content


async def chat_or_partial(
    messages: list[dict[str, str]],
    **kwargs: Any,
) -> str:
    """chat() that degrades to the partial text instead of failing on truncation.

    Use for conversational / one-shot endpoints where a partial answer is still
    better than a hard error. Tutorial generation must use chat() directly.
    """
    try:
        return await chat(messages, **kwargs)
    except AIOutputTruncated as exc:
        _log.warning("ai truncated, keeping partial (%d chars)", len(exc.partial))
        return exc.partial


def _extract_json_block(content: str) -> str:
    m = re.search(r"\{[\s\S]*\}", content or "")
    return m.group(0) if m else (content or "")


def _loads(raw: str | None) -> Any | None:
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def _repair_json(raw: str | None) -> str | None:
    """Best-effort rescue of truncated JSON.

    Strategy 1 closes an unterminated string and every open container.
    Strategy 2 walks back to the last comma at a safe boundary and retries, so
    a half-written object member is dropped instead of corrupting the document.
    """
    if not raw:
        return None
    text = raw.strip()
    start = text.find("{")
    if start < 0:
        return None
    text = text[start:]

    # Positions of commas that are outside any string literal.
    safe_cuts: list[int] = []
    depth = 0
    in_str = False
    esc = False
    for i, ch in enumerate(text):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            depth += 1
        elif ch in "}]":
            depth -= 1
            if depth == 0:
                closed = _loads(text[: i + 1])
                if closed is not None:
                    return text[: i + 1]
        elif ch == ",":
            safe_cuts.append(i)

    def _close(cut: int | None) -> str | None:
        body = text if cut is None else text[:cut]
        stack: list[str] = []
        in_s = False
        esc_s = False
        for ch in body:
            if in_s:
                if esc_s:
                    esc_s = False
                elif ch == "\\":
                    esc_s = True
                elif ch == '"':
                    in_s = False
                continue
            if ch == '"':
                in_s = True
            elif ch == "{":
                stack.append("}")
            elif ch == "[":
                stack.append("]")
            elif ch in "}]":
                if stack:
                    stack.pop()
        out = body
        if in_s:
            if out.endswith("\\"):
                out = out[:-1]
            out += '"'
        out = re.sub(r"[,:]\s*$", "", out)
        out += "".join(reversed(stack))
        return out if _loads(out) is not None else None

    fixed = _close(None)
    if fixed is not None:
        return fixed
    for cut in reversed(safe_cuts[-8:]):
        fixed = _close(cut)
        if fixed is not None:
            return fixed
    return None


async def chat_json(
    messages: list[dict[str, str]],
    *,
    temperature: float = 0.7,
    max_tokens: int = 2000,
    model: str | None = None,
    retries: int = 2,
) -> dict[str, Any]:
    """JSON chat with truncation-aware retries and salvage repair."""
    tokens = max_tokens
    last_detail = ""
    for attempt in range(retries + 1):
        try:
            content = await chat(
                messages,
                temperature=temperature,
                max_tokens=tokens,
                json_mode=True,
                model=model,
            )
        except AIOutputTruncated as exc:
            last_detail = f"truncated at {exc.tokens} tokens"
            repaired = _loads(_repair_json(exc.partial))
            if isinstance(repaired, dict):
                _log.warning("chat_json salvaged truncated output via repair")
                return repaired
            if attempt >= retries:
                break
            tokens = min(int(tokens * 1.6) or tokens + 512, MAX_TOKENS_CEILING)
            _log.warning("chat_json retry %d with max_tokens=%d", attempt + 1, tokens)
            continue

        parsed = _loads(_extract_json_block(content))
        if isinstance(parsed, dict):
            return parsed
        repaired = _loads(_repair_json(_extract_json_block(content)))
        if isinstance(repaired, dict):
            _log.warning("chat_json repaired malformed JSON")
            return repaired
        last_detail = "invalid JSON"
        if attempt >= retries:
            break
        tokens = min(int(tokens * 1.6) or tokens + 512, MAX_TOKENS_CEILING)
        _log.warning("chat_json retry %d after invalid JSON", attempt + 1)

    raise HTTPException(
        status_code=502, detail=f"AI 返回非 JSON ({last_detail})"
    )


def lang_pair(body: dict[str, Any] | None) -> tuple[str, str]:
    body = body or {}
    lang = "en" if body.get("language") == "en" else "zh"
    name = body.get("languageName") or ("Chinese" if lang == "zh" else "English")
    return lang, name


def clean_meta(content: str) -> str:
    if not content:
        return content
    cleaned = content
    cleaned = re.sub(r"\(?\s*Word\s+Count\s*:\s*\d+\s*\)?", "", cleaned, flags=re.I)
    cleaned = re.sub(r"^#{1,6}\s*Word\s+Count\s*:.*$", "", cleaned, flags=re.I | re.M)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()
