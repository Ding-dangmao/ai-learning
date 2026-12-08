"""TOPC study API — browser talks here only; DB access stays server-side."""

from __future__ import annotations

import logging

from fastapi import FastAPI

from app.ai import router as ai_router
from app.egg import router as egg_router
from app.profiles import router as profiles_router
from app.proxy import router as proxy_router
from app.sessions import router as sessions_router
from app.share import router as share_router

# Uvicorn only configures its own loggers; app loggers (plan/LLM stages) would be
# dropped at the default WARNING level and leave us blind when a request stalls.
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)

app = FastAPI(title="TOPC Study API", version="1.3.0")
app.include_router(egg_router)
app.include_router(profiles_router)
app.include_router(sessions_router)
app.include_router(ai_router)
app.include_router(proxy_router)
app.include_router(share_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
