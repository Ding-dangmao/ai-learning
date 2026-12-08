"""AI helpers hosted on study-api (replaces Supabase Edge for related topics)."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import UserCtx, current_user
from app import llm

router = APIRouter(prefix="/ai", tags=["ai"])


def ok(data: Any = None) -> dict[str, Any]:
    return {"code": 0, "message": "ok", "data": data}


class RelatedTopicsIn(BaseModel):
    content: str = Field(description="当前内容正文，最多截取 6000 字")
    topic: str = Field(description="当前主题")
    title: str | None = Field(default=None, description="内容标题，可空")
    language: str | None = Field(default="zh", description="语言：zh / en")
    languageName: str | None = Field(default=None, description="语言显示名，如 Chinese")


@router.post("/related-topics")
async def related_topics(
    body: RelatedTopicsIn, user: UserCtx = Depends(current_user)
) -> dict[str, Any]:
    _ = user
    lang = "en" if body.language == "en" else "zh"
    lang_name = body.languageName or ("Chinese" if lang == "zh" else "English")
    topic = body.topic.strip()
    content = (body.content or "")[:6000]
    if not topic or not content:
        raise HTTPException(status_code=400, detail="content 与 topic 必填")

    prompt = f"""You are an expert learning assistant. Based on the following content about "{topic}",
suggest exactly 4 related topics for deep dives that would enhance understanding.
These should be specific concepts or ideas that are related to but extend beyond the main content.

Content: {content}

For each topic, provide:
1. A concise title (3-6 words) in {lang_name}
2. A brief description (1-2 sentences) in {lang_name}
3. A relevance score between 0.7 and 1.0 (higher = more relevant)

Respond in JSON format:
{{
  "topics": [
    {{
      "id": "unique-id-1",
      "title": "Topic Title",
      "description": "Brief description of why this topic is relevant",
      "similarity": 0.9
    }}
  ]
}}"""

    try:
        parsed = await llm.chat_json([{"role": "user", "content": prompt}])
        topics = parsed.get("topics") or []
        out = []
        for t in topics[:4]:
            out.append(
                {
                    "id": t.get("id") or str(uuid.uuid4()),
                    "title": t.get("title") or topic,
                    "description": t.get("description") or "",
                    "similarity": float(t.get("similarity") or 0.8),
                }
            )
        if out:
            return ok({"topics": out})
    except HTTPException:
        raise
    except Exception:
        pass

    fallback = [
        {
            "id": str(uuid.uuid4()),
            "title": f"深入理解{topic}" if lang == "zh" else f"Advanced {topic}",
            "description": (
                f"围绕「{topic}」继续展开核心概念与易混点。"
                if lang == "zh"
                else f"Go deeper into core ideas around {topic}."
            ),
            "similarity": 0.9,
        },
        {
            "id": str(uuid.uuid4()),
            "title": f"{topic}实践" if lang == "zh" else f"{topic} in Practice",
            "description": (
                f"把{topic}用到真实场景里的步骤与例子。"
                if lang == "zh"
                else f"Apply {topic} in realistic scenarios."
            ),
            "similarity": 0.85,
        },
        {
            "id": str(uuid.uuid4()),
            "title": f"{topic}常见模式" if lang == "zh" else f"{topic} Patterns",
            "description": (
                f"总结{topic}里反复出现的结构与写法。"
                if lang == "zh"
                else f"Recurring patterns when working with {topic}."
            ),
            "similarity": 0.8,
        },
        {
            "id": str(uuid.uuid4()),
            "title": f"与{topic}相关的扩展" if lang == "zh" else f"Beyond {topic}",
            "description": (
                f"相邻知识域，帮助你把{topic}放到更大图景里。"
                if lang == "zh"
                else f"Neighboring ideas that contextualize {topic}."
            ),
            "similarity": 0.75,
        },
    ]
    return ok({"topics": fallback})
