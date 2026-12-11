from __future__ import annotations

import asyncio
import json
import os
import time
import uuid
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

import store
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from querio_sdk import ApiError, Querio, ServiceCredentials
from runtime import ChatRuntime, Turn, refresh_cell

TITLE_PREFIX = "[Embedded example] "
IDLE_SECONDS = 15 * 60
DATASOURCES = [slug.strip() for slug in os.environ.get("QUERIO_DATASOURCES", "").split(",") if slug.strip()]


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    credentials = ServiceCredentials(client_id=os.environ["QUERIO_CLIENT_ID"],
                                     client_secret=os.environ["QUERIO_CLIENT_SECRET"])
    app.state.db = store.connect()
    store.seed(app.state.db, history=os.environ.get("APP_SEED_HISTORY", "true") == "true")
    app.state.runtimes = {}
    async with Querio(credentials=credentials, base_url=os.environ["QUERIO_API_URL"],
                      workspace=os.environ["QUERIO_WORKSPACE_ID"]) as sdk:
        app.state.sdk = sdk
        models = await sdk.models.list()
        app.state.model = os.environ.get("QUERIO_MODEL") or models["defaultModel"]
        reaper = asyncio.create_task(reap(app))
        try:
            yield
        finally:
            reaper.cancel()
            await asyncio.gather(*(runtime.close() for runtime in app.state.runtimes.values()),
                                 return_exceptions=True)


async def reap(app: FastAPI) -> None:
    while True:
        await asyncio.sleep(60)
        for chat_id, runtime in tuple(app.state.runtimes.items()):
            busy = any(turn.status not in {"completed", "failed", "cancelled"} for turn in runtime.turns)
            if not busy and not runtime.listeners and time.monotonic() - runtime.last_used > IDLE_SECONDS:
                app.state.runtimes.pop(chat_id, None)
                await runtime.close()


app = FastAPI(lifespan=lifespan)


@app.exception_handler(ApiError)
async def api_error(request: Request, error: ApiError) -> JSONResponse:
    return JSONResponse({"detail": f"Querio returned HTTP {error.status}", "querio": error.response.text[:500]},
                        status_code=502)


def db() -> Any:
    return app.state.db


def sdk() -> Querio:
    return app.state.sdk


def current(user_id: str | None) -> dict[str, Any]:
    person = store.user(db(), user_id or store.SEED["users"][0]["id"])
    if not person:
        raise HTTPException(401, "Unknown user")
    return person


def require_admin(person: dict[str, Any]) -> None:
    if person["role"] != "admin":
        raise HTTPException(403, "Admins only")


class Ask(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class Save(BaseModel):
    queryId: str
    cellId: str
    title: str = Field(min_length=1, max_length=200)


class Export(BaseModel):
    queryId: str
    cellId: str
    format: str = Field(pattern="^(csv|tsv|json)$")


@app.get("/api/bootstrap")
async def bootstrap(x_app_user: str | None = Header(default=None)) -> Any:
    person = current(x_app_user)
    workspace = await sdk().workspace.show()
    return {
        "user": person,
        "users": store.users(db()),
        "quota": store.quota(db(), person),
        "questions": store.questions(person["department"]),
        "chats": store.chats(db(), person["id"]),
        "saved": store.saved(db(), person["id"]),
        "model": app.state.model,
        "workspace": {"id": workspace["id"], "name": workspace["name"]},
        "datasources": DATASOURCES,
    }


@app.get("/api/dashboard")
async def dashboard(x_app_user: str | None = Header(default=None)) -> Any:
    return store.dashboard(db(), current(x_app_user))


@app.get("/api/admin")
async def admin(x_app_user: str | None = Header(default=None)) -> Any:
    require_admin(current(x_app_user))
    return store.admin(db())


@app.get("/api/analytics")
async def analytics(range: str = Query(default="30d"), x_app_user: str | None = Header(default=None)) -> Any:
    require_admin(current(x_app_user))
    return store.analytics(db(), range)


def finished(turn: Turn) -> None:
    rows = next((cell["presentation"].get("totalRows") or 0 for cell in turn.cells if cell["kind"] == "table"), 0)
    sql = next((statement for cell in turn.cells for statement in cell["sql"]), None)
    tokens = turn.tokens()
    store.update_query(
        db(), turn.query_id, status=turn.status, run_id=turn.run_id, rows=rows,
        completed_at=store.iso(store.now()), input_tokens=tokens["input"], output_tokens=tokens["output"],
        model=turn.model or app.state.model, sql=sql,
    )


def ensure_quota(person: dict[str, Any]) -> None:
    if store.quota(db(), person)["remaining"] <= 0:
        raise HTTPException(429, "Monthly query quota reached. Ask an admin to raise it.")


async def runtime_for(chat_id: str) -> ChatRuntime:
    runtime = app.state.runtimes.get(chat_id)
    if runtime and not runtime.closed:
        return runtime
    runtime = ChatRuntime(sdk(), chat_id, DATASOURCES, app.state.model, finished)
    app.state.runtimes[chat_id] = runtime
    asyncio.create_task(runtime.open())
    return runtime


@app.post("/api/chats")
async def create_chat(body: Ask, x_app_user: str | None = Header(default=None)) -> Any:
    person = current(x_app_user)
    ensure_quota(person)
    title = body.text.strip()[:80]
    notebook = await sdk().notebooks.create(body={"title": f"{TITLE_PREFIX}{person['name']}: {title}"})
    chat_id = notebook["id"]
    store.insert_chat(db(), chat_id, person["id"], title)
    runtime = await runtime_for(chat_id)
    query_id = f"q_{uuid.uuid4().hex[:16]}"
    store.insert_query(db(), query_id, person["id"], chat_id, body.text)
    asyncio.create_task(ask(runtime, query_id, body.text))
    return {"chatId": chat_id, "queryId": query_id}


async def ask(runtime: ChatRuntime, query_id: str, text: str) -> None:
    try:
        turn = await runtime.ask(query_id, text)
        store.update_query(db(), query_id, run_id=turn.run_id, status="running")
    except Exception as error:
        store.update_query(db(), query_id, status="failed", completed_at=store.iso(store.now()))
        runtime.open_error = str(error)
        runtime.publish()


@app.post("/api/chats/{chat_id}/messages")
async def follow_up(chat_id: str, body: Ask, x_app_user: str | None = Header(default=None)) -> Any:
    person = current(x_app_user)
    owned(chat_id, person)
    ensure_quota(person)
    runtime = await runtime_for(chat_id)
    if any(turn.status not in {"completed", "failed", "cancelled"} for turn in runtime.turns):
        raise HTTPException(409, "Wait for the current answer to finish.")
    query_id = f"q_{uuid.uuid4().hex[:16]}"
    store.insert_query(db(), query_id, person["id"], chat_id, body.text)
    asyncio.create_task(ask(runtime, query_id, body.text))
    return {"chatId": chat_id, "queryId": query_id}


def owned(chat_id: str, person: dict[str, Any]) -> dict[str, Any]:
    chat = store.chat(db(), chat_id)
    if not chat or (chat["user_id"] != person["id"] and person["role"] != "admin"):
        raise HTTPException(404, "Chat not found")
    return chat


@app.post("/api/chats/{chat_id}/cancel")
async def cancel(chat_id: str, x_app_user: str | None = Header(default=None)) -> Any:
    owned(chat_id, current(x_app_user))
    runtime = app.state.runtimes.get(chat_id)
    if not runtime:
        raise HTTPException(409, "No live session")
    await runtime.cancel()
    return {"ok": True}


@app.get("/api/chats/{chat_id}")
async def history(chat_id: str, x_app_user: str | None = Header(default=None)) -> Any:
    owned(chat_id, current(x_app_user))
    runtime = app.state.runtimes.get(chat_id)
    if runtime and not runtime.closed:
        return runtime.snapshot()
    from runtime import shape_cells

    turns = await sdk().conversations.list_turns(id=chat_id, order="asc", limit=100)
    by_run = {row["run_id"]: row for row in store.chat_queries(db(), chat_id) if row["run_id"]}
    views = []
    for item in turns["items"]:
        output = item.get("output") or {}
        row = by_run.get(item["id"], {})
        views.append({
            "queryId": row.get("id"), "runId": item["id"], "prompt": (item.get("input") or {}).get("text"),
            "status": item["status"], "messages": [m["markdown"] for m in output.get("assistantMessages") or []],
            "steps": [], "cells": shape_cells(output), "answer": output.get("finalAnswerMarkdown"),
            "error": item.get("error"), "seconds": store.duration(row) if row else None,
            "model": row.get("model"), "tokens": {"input": row.get("input_tokens") or 0,
                                                   "output": row.get("output_tokens") or 0},
        })
    return {"chatId": chat_id, "state": "closed", "error": None, "turns": views, "exportable": []}


@app.get("/api/chats/{chat_id}/stream")
async def stream(chat_id: str, request: Request, x_app_user: str | None = Header(default=None),
                 user: str | None = Query(default=None)) -> StreamingResponse:
    owned(chat_id, current(x_app_user or user))
    runtime = app.state.runtimes.get(chat_id)
    if not runtime:
        raise HTTPException(409, "No live session")
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    runtime.listeners.add(queue)
    queue.put_nowait(runtime.snapshot())

    async def body() -> AsyncGenerator[str, None]:
        try:
            while not await request.is_disconnected():
                try:
                    snapshot = await asyncio.wait_for(queue.get(), timeout=15)
                except TimeoutError:
                    yield ": ping\n\n"
                    continue
                while not queue.empty():
                    snapshot = queue.get_nowait()
                yield f"data: {json.dumps(snapshot)}\n\n"
        finally:
            runtime.listeners.discard(queue)

    return StreamingResponse(body(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/exports")
async def export(body: Export, x_app_user: str | None = Header(default=None)) -> Response:
    person = current(x_app_user)
    row = store.query(db(), body.queryId)
    if not row or not row["chat_id"]:
        raise HTTPException(404, "Query not found")
    owned(row["chat_id"], person)
    runtime = app.state.runtimes.get(row["chat_id"])
    if not runtime or runtime.closed:
        raise HTTPException(409, "The live session has ended. Reopen the saved result to export it in full.")
    try:
        content = await runtime.export(body.cellId, body.format)
    except LookupError as error:
        raise HTTPException(409, str(error)) from error
    rows = content.count(b"\n") - 1 if body.format != "json" else None
    store.record_export(db(), person["id"], body.queryId, body.cellId, body.format, rows)
    media = {"csv": "text/csv", "tsv": "text/tab-separated-values", "json": "application/json"}[body.format]
    return Response(content, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="export-{body.cellId}.{body.format}"'})


@app.get("/api/saved")
async def saved(x_app_user: str | None = Header(default=None)) -> Any:
    return store.saved(db(), current(x_app_user)["id"])


@app.post("/api/saved")
async def save(body: Save, x_app_user: str | None = Header(default=None)) -> Any:
    person = current(x_app_user)
    row = store.query(db(), body.queryId)
    if not row or not row["chat_id"]:
        raise HTTPException(404, "Query not found")
    owned(row["chat_id"], person)
    snapshot = await history(row["chat_id"], x_app_user)
    cell = next((c for t in snapshot["turns"] for c in t["cells"] if c["cellId"] == body.cellId), None)
    if not cell:
        raise HTTPException(404, "Cell not found in this conversation")
    saved_id = f"s_{uuid.uuid4().hex[:12]}"
    store.insert_saved(db(), saved_id, person["id"], body.title, row["chat_id"], body.cellId, cell["kind"], cell)
    return store.saved_one(db(), saved_id)


@app.post("/api/saved/{saved_id}/refresh")
async def refresh(saved_id: str, x_app_user: str | None = Header(default=None)) -> Any:
    person = current(x_app_user)
    entry = store.saved_one(db(), saved_id)
    if not entry or entry["user_id"] != person["id"]:
        raise HTTPException(404, "Saved result not found")
    live = app.state.runtimes.get(entry["notebook_id"])
    if live and not live.closed:
        app.state.runtimes.pop(entry["notebook_id"], None)
        await live.close()
    started = time.monotonic()
    try:
        result = await refresh_cell(sdk(), entry["notebook_id"], entry["cell_id"], DATASOURCES)
    except (RuntimeError, LookupError, TimeoutError) as error:
        raise HTTPException(409, str(error) or "Refresh timed out") from error
    store.update_saved(db(), saved_id, result["cell"])
    return {**store.saved_one(db(), saved_id), "seconds": round(time.monotonic() - started, 1)}


@app.delete("/api/saved/{saved_id}")
async def unsave(saved_id: str, x_app_user: str | None = Header(default=None)) -> Any:
    store.delete_saved(db(), saved_id, current(x_app_user)["id"])
    return {"ok": True}

