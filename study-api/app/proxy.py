"""
Authenticated BFF to study data plane (topc_learn via PostgREST).
functions/v1/* → edge_bridge (replaces dead Supabase Edge).
Also proxies BookGraph figure images for tutorial embedding.
"""

from __future__ import annotations

import json
import os
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from app.auth import UserCtx, current_user
from app.edge_bridge import dispatch as edge_dispatch

router = APIRouter(tags=["proxy"])

PGRST_URL = os.environ.get("PGRST_URL", "http://study-rest:3000").rstrip("/")


async def _forward(
    request: Request,
    url: str,
    *,
    user: UserCtx,
) -> Response:
    method = request.method.upper()
    body = await request.body()
    headers: dict[str, str] = {
        "Accept": request.headers.get("accept", "application/json"),
        "x-topc-user-id": user.id,
    }
    if user.username:
        headers["x-topc-username"] = user.username
    ct = request.headers.get("content-type")
    if ct:
        headers["Content-Type"] = ct
    for h in (
        "prefer",
        "range",
        "content-profile",
        "accept-profile",
        "x-upsert",
    ):
        if request.headers.get(h):
            headers[h] = request.headers[h]

    if request.url.query:
        url = f"{url}?{request.url.query}"

    try:
        async with httpx.AsyncClient(timeout=180.0) as client:
            up = await client.request(method, url, headers=headers, content=body)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"upstream error: {exc}") from exc

    out_headers: dict[str, str] = {}
    for h in ("content-type", "content-range", "preference-applied", "location"):
        if up.headers.get(h):
            out_headers[h] = up.headers[h]
    return Response(
        content=up.content,
        status_code=up.status_code,
        headers=out_headers,
        media_type=up.headers.get("content-type"),
    )


@router.get("/pg/{full_path:path}", operation_id="pg_get")
@router.head("/pg/{full_path:path}", operation_id="pg_head")
@router.post("/pg/{full_path:path}", operation_id="pg_post")
@router.put("/pg/{full_path:path}", operation_id="pg_put")
@router.patch("/pg/{full_path:path}", operation_id="pg_patch")
@router.delete("/pg/{full_path:path}", operation_id="pg_delete")
@router.options("/pg/{full_path:path}", operation_id="pg_options")
async def pg_gateway(
    full_path: str,
    request: Request,
    user: UserCtx = Depends(current_user),
) -> Response:
    if request.method == "OPTIONS":
        return Response(status_code=204)

    if full_path.startswith("rest/v1/"):
        rest_path = full_path[len("rest/v1/") :]
        if not rest_path or ".." in rest_path:
            raise HTTPException(status_code=400, detail="bad rest path")
        return await _forward(request, f"{PGRST_URL}/{rest_path}", user=user)

    if full_path.startswith("functions/v1/"):
        name = full_path[len("functions/v1/") :].strip("/")
        if not name or "/" in name or ".." in name:
            raise HTTPException(status_code=400, detail="bad function name")
        raw = await request.body()
        try:
            body = json.loads(raw.decode("utf-8") or "{}") if raw else {}
        except json.JSONDecodeError:
            body = {}
        if not isinstance(body, dict):
            body = {"_value": body}
        return await edge_dispatch(name, body, user)

    if full_path.startswith("auth/v1/"):
        raise HTTPException(status_code=403, detail="use TOPC auth")

    raise HTTPException(status_code=404, detail="path not allowed")


@router.get("/bookgraph/books/{book_id}/images/{block_id}")
async def proxy_bookgraph_image(
    book_id: UUID,
    block_id: UUID,
    user: UserCtx = Depends(current_user),
) -> Response:
    """Stream a BookGraph figure into tutorials (authenticated BFF)."""
    _ = user
    from app import bookgraph

    raw, content_type = await bookgraph.fetch_book_image_bytes(str(book_id), str(block_id))
    return Response(
        content=raw,
        media_type=content_type,
        headers={
            "Cache-Control": "private, max-age=3600",
            "Content-Disposition": f'inline; filename="{block_id}"',
        },
    )
