"""TOPC article code sandbox — slim FastAPI sidecar (migrated from knowledge-hub)."""

from __future__ import annotations

import os
import threading
import time
from collections import defaultdict, deque
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from sandbox import MAX_CONCURRENT, execute, toolchain_status
from sandbox_types import Lang

app = FastAPI(title="TOPC code sandbox", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

Mode = Literal["local", "docker"]

RATE_LIMIT = int(os.getenv("SANDBOX_RATE_LIMIT", "30"))
RATE_WINDOW = float(os.getenv("SANDBOX_RATE_WINDOW", "60"))
_hits: dict[str, deque[float]] = defaultdict(deque)
_lock = threading.Lock()


def _allow(ip: str) -> bool:
    now = time.time()
    with _lock:
        q = _hits[ip]
        while q and now - q[0] > RATE_WINDOW:
            q.popleft()
        if len(q) >= RATE_LIMIT:
            return False
        q.append(now)
        return True


class RunRequest(BaseModel):
    language: Lang
    code: str = Field(min_length=1, max_length=40_000)
    mode: Mode | None = None
    timeout: float | None = Field(default=None, ge=0.5, le=5)


class RunResponse(BaseModel):
    ok: bool
    status: str
    stdout: str
    stderr: str
    time: float | None = None
    engine: str = "local"


@app.get("/api/health")
def health() -> dict[str, object]:
    tools = toolchain_status()
    return {
        "status": "ok",
        "service": "topc-code-sandbox",
        "default_mode": os.getenv("SANDBOX_MODE", "local"),
        "rate_limit": RATE_LIMIT,
        "rate_window_sec": RATE_WINDOW,
        "max_concurrent": MAX_CONCURRENT,
        "isolation": "bwrap" if tools.get("bwrap") else "rlimit-only",
        "toolchain": tools,
    }


@app.post("/api/run", response_model=RunResponse)
def run_code(body: RunRequest, request: Request) -> RunResponse:
    client = request.client.host if request.client else "unknown"
    if not _allow(client):
        raise HTTPException(status_code=429, detail="请求过于频繁，请稍后再试")

    mode = body.mode
    if os.getenv("SANDBOX_ALLOW_CLIENT_MODE", "0") != "1":
        mode = None

    result = execute(
        body.language,
        body.code,
        mode=mode,
        timeout=body.timeout or float(os.getenv("SANDBOX_TIMEOUT", "3")),
    )
    return RunResponse(
        ok=result.ok,
        status=result.status,
        stdout=result.stdout,
        stderr=result.stderr,
        time=result.time,
        engine=result.engine,
    )
