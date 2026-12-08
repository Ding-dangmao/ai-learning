from __future__ import annotations

import os

import httpx
from fastapi import Header, HTTPException
from pydantic import BaseModel

AUTH_ME_URL = os.environ.get(
    "TOPC_AUTH_ME_URL", "http://host.docker.internal:8088/api/auth/me"
)


class UserCtx(BaseModel):
    id: str
    username: str | None = None


def current_user(authorization: str | None = Header(default=None)) -> UserCtx:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="缺少 Authorization")
    token = authorization.split(" ", 1)[1].strip()
    try:
        res = httpx.get(
            AUTH_ME_URL,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            timeout=8.0,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail=f"鉴权服务不可用: {exc}") from exc
    if res.status_code != 200:
        raise HTTPException(status_code=401, detail="会话无效或已过期")
    body = res.json()
    user = (body or {}).get("data") or {}
    uid = user.get("id")
    if not uid:
        raise HTTPException(status_code=401, detail="会话无效")
    return UserCtx(id=str(uid), username=user.get("username"))
