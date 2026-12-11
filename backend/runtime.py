from __future__ import annotations

import asyncio
import base64
import re
import time
import uuid
from contextlib import aclosing
from datetime import UTC, datetime
from typing import Any, Callable

from querio_sdk import ApiError, Querio

TERMINAL = {"completed", "failed", "cancelled"}
UI_ELEMENT_RE = re.compile(r"<querio-ui-element\b[^>]*\bobject-id=(['\"])(.*?)\1")
SQL_RE = re.compile(r"cee\.sql\(\s*(?:f?\"\"\"(.*?)\"\"\"|f?'''(.*?)'''|f?\"((?:[^\"\\]|\\.)*)\"|f?'((?:[^'\\]|\\.)*)')", re.S)

INSTRUCTIONS = (
    "You answer data questions for business users. Answer concisely in the language of the question. "
    "Put every query and result in notebook cells, never in scratch code. Return the final result as a "
    "table cell. Add an Altair chart cell when the question asks for a trend, breakdown or comparison. "
    "Never invent data or say a query ran when it did not."
)


def ui_element_ids(html: str) -> list[str]:
    return [match.group(2) for match in UI_ELEMENT_RE.finditer(html)]


async def export_table(sdk: Querio, session_id: str, element_id: str, format: str, timeout: float = 60) -> bytes:
    call_id = str(uuid.uuid4())
    async with asyncio.timeout(timeout), aclosing(sdk.sessions.events(id=session_id)) as events:
        # NOTE: Results only reach subscribers connected at call time; the first frame proves the stream is live.
        await anext(events)
        await sdk.sessions.execute(id=session_id, body={"type": "function-call", "data": {
            "functionCallId": call_id, "namespace": element_id, "functionName": "export", "args": {"format": format},
        }})
        async for event in events:
            if event.type != "function-call-result" or event.data.get("function_call_id") != call_id:
                continue
            status = event.data.get("status") or {}
            if status.get("code") not in (None, "ok"):
                raise RuntimeError(status.get("message") or "Export failed")
            url = (event.data.get("return_value") or {}).get("url") or ""
            header, _, payload = url.removeprefix("data:").partition(",")
            if not header.endswith(";base64"):
                raise ValueError("Table export did not return a base64 data URL")
            return base64.b64decode(payload)
    raise RuntimeError("Session event stream ended before the export arrived")


def extract_sql(code: str | None) -> list[str]:
    if not code:
        return []
    found = []
    for match in SQL_RE.finditer(code):
        text = next(group for group in match.groups() if group is not None)
        found.append(re.sub(r"\n\s*\n", "\n", text).strip())
    return found


def shape_cells(output: dict[str, Any] | None) -> list[dict[str, Any]]:
    cells = []
    for cell in (output or {}).get("cells") or []:
        presentation = cell.get("presentation") or {}
        kind = presentation.get("type")
        if kind not in {"table", "chart", "html"}:
            continue
        code = (cell.get("source") or {}).get("code")
        cells.append({"cellId": cell["cellId"], "kind": kind, "presentation": presentation,
                      "code": code, "sql": extract_sql(code)})
    return cells


def model_id(value: str | None) -> str | None:
    if not value:
        return None
    return re.sub(r"^(?:[a-z]{2}\.)?(?:anthropic|openai)\.", "", value)


def step_label(tool: dict[str, Any]) -> str:
    command = ((tool.get("args") or {}).get("command") or "").strip()
    if "querio context" in command:
        return "Reading workspace context"
    if "querio code exec" in command or "cee.sql" in command:
        return "Running query"
    if tool.get("tool_name") in {"create_cell", "edit_cell", "run_cell", "notebook"}:
        return "Updating notebook"
    return tool.get("tool_name") or "Working"


class Turn:
    def __init__(self, query_id: str, prompt: str) -> None:
        self.query_id = query_id
        self.prompt = prompt
        self.run_id: str | None = None
        self.status = "pending"
        self.messages: dict[str, str] = {}
        self.order: list[str] = []
        self.steps: list[str] = []
        self.cells: list[dict[str, Any]] = []
        self.answer: str | None = None
        self.error: str | None = None
        self.usage: dict[str, dict[str, int]] = {}
        self.run_usage: dict[str, int] | None = None
        self.model: str | None = None
        self.started = time.monotonic()
        self.started_at = datetime.now(UTC).isoformat()
        self.seconds: float | None = None

    def view(self) -> dict[str, Any]:
        return {
            "queryId": self.query_id, "runId": self.run_id, "prompt": self.prompt, "status": self.status,
            "messages": [self.messages[key] for key in self.order if self.messages.get(key)],
            "steps": self.steps, "cells": self.cells, "answer": self.answer, "error": self.error,
            "seconds": self.seconds, "startedAt": self.started_at, "model": self.model, "tokens": self.tokens(),
        }

    def tokens(self) -> dict[str, int]:
        if self.run_usage:
            usage = self.run_usage
            return {"input": usage.get("inputTokens", 0) + usage.get("cacheReadTokens", 0)
                     + usage.get("cacheWriteTokens", 0), "output": usage.get("outputTokens", 0)}
        return {
            "input": sum(u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0)
                         + u.get("cache_creation_input_tokens", 0) for u in self.usage.values()),
            "output": sum(u.get("output_tokens", 0) for u in self.usage.values()),
        }


class ChatRuntime:
    def __init__(self, sdk: Querio, chat_id: str, datasources: list[str], model: str | None,
                 on_finish: Callable[[Turn], None]) -> None:
        self.sdk = sdk
        self.chat_id = chat_id
        self.datasources = datasources
        self.model = model
        self.on_finish = on_finish
        self.environment_id: str | None = None
        self.turns: list[Turn] = []
        self.listeners: set[asyncio.Queue[dict[str, Any]]] = set()
        self.elements: dict[str, list[str]] = {}
        self.tasks: list[asyncio.Task[None]] = []
        self.state = "opening"
        self.last_used = time.monotonic()
        self.closed = False
        self.opened = asyncio.Event()
        self.open_error: str | None = None

    async def open(self) -> None:
        try:
            environment = await self.sdk.environments.create(body={}, wait=True)
            self.environment_id = environment["id"]
            await self.sdk.sessions.open(body={
                "id": self.chat_id, "notebookId": self.chat_id, "environmentId": self.environment_id,
                "config": {"datasourceSlugs": self.datasources},
            }, wait=True)
            config: dict[str, Any] = {"datasourceSlugs": self.datasources, "instructions": INSTRUCTIONS}
            if self.model:
                config["model"] = self.model
            await self.sdk.agent_sessions.create(body={
                "id": self.chat_id, "notebookSessionId": self.chat_id,
                "environmentId": self.environment_id, "config": config,
            }, wait=True)
            self.tasks = [
                asyncio.create_task(self.follow("agent", lambda: self.sdk.agent_sessions.events(id=self.chat_id))),
                asyncio.create_task(self.follow("notebook", lambda: self.sdk.sessions.events(id=self.chat_id))),
            ]
            self.state = "ready"
        except Exception as error:
            self.state = "failed"
            self.open_error = str(error)
            await self.close()
            raise
        finally:
            self.opened.set()
            self.publish()

    async def follow(self, name: str, subscribe: Callable[[], Any]) -> None:
        while not self.closed:
            try:
                async with aclosing(subscribe()) as events:
                    async for event in events:
                        if event.type == "session.resync-required":
                            break
                        if event.type == "session.closed":
                            return
                        self.handle(name, event.type, {"data": event.data, "runId": event.run_id})
            except asyncio.CancelledError:
                return
            except Exception:
                await asyncio.sleep(1)

    def turn_for(self, run_id: str | None) -> Turn | None:
        for turn in reversed(self.turns):
            if run_id and turn.run_id == run_id:
                return turn
        return self.turns[-1] if self.turns and self.turns[-1].status not in TERMINAL else None

    def handle(self, stream: str, kind: str | None, payload: dict[str, Any]) -> None:
        data = payload.get("data") or {}
        if stream == "notebook":
            output = data.get("output") or {}
            if kind == "cell-op" and output.get("mimetype") == "text/html":
                ids = ui_element_ids(output.get("data") or "")
                if ids:
                    self.elements[data["cell_id"]] = ids
            return
        turn = self.turn_for(payload.get("runId") or data.get("id"))
        if not turn:
            return
        if kind == "agent-message-update":
            message = data.get("message") or {}
            key = data.get("correlation_id") and f"{message.get('timestamp')}"
            text = "".join(block.get("text", "") for block in message.get("content") or [] if block.get("type") == "text")
            if key and text:
                if key not in turn.messages:
                    turn.order.append(key)
                turn.messages[key] = text
                turn.model = model_id(message.get("model")) or turn.model
        elif kind == "agent-message-end":
            message = data.get("message") or {}
            if message.get("role") == "assistant" and message.get("usage") and data.get("entry_id"):
                turn.usage[data["entry_id"]] = message["usage"]
        elif kind == "agent-tool-start":
            label = step_label(data)
            if not turn.steps or turn.steps[-1] != label:
                turn.steps.append(label)
        elif kind == "run-status":
            turn.run_id = turn.run_id or data.get("id")
            turn.status = data.get("status") or turn.status
            if turn.status in TERMINAL:
                self.finish(turn, data)
        self.publish()

    def finish(self, turn: Turn, run: dict[str, Any]) -> None:
        if turn.seconds is not None:
            return
        output = run.get("output") or {}
        turn.cells = shape_cells(output)
        turn.answer = output.get("finalAnswerMarkdown")
        turn.error = run.get("error")
        turn.run_usage = output.get("usage")
        turn.seconds = round(time.monotonic() - turn.started, 1)
        self.on_finish(turn)

    async def ask(self, query_id: str, text: str) -> Turn:
        turn = Turn(query_id, text)
        self.turns.append(turn)
        self.last_used = time.monotonic()
        self.publish()
        await self.opened.wait()
        if self.state != "ready":
            turn.status = "failed"
            turn.error = self.open_error or "Session is not ready"
            self.publish()
            raise RuntimeError(turn.error)
        accepted = await self.sdk.agent_sessions.event(
            id=self.chat_id, body={"type": "message", "data": {"text": text}}
        )
        turn.run_id = accepted.get("runId")
        self.publish()
        return turn

    async def cancel(self) -> None:
        await self.sdk.agent_sessions.event(id=self.chat_id, body={"type": "interrupt", "data": {}})

    async def export(self, cell_id: str, format: str) -> bytes:
        ids = self.elements.get(cell_id)
        if not ids:
            raise LookupError("This table is not live in the session any more.")
        self.last_used = time.monotonic()
        return await export_table(self.sdk, self.chat_id, ids[-1], format)

    def snapshot(self) -> dict[str, Any]:
        return {"chatId": self.chat_id, "state": self.state, "error": self.open_error,
                "turns": [turn.view() for turn in self.turns],
                "exportable": sorted(self.elements)}

    def publish(self) -> None:
        snapshot = self.snapshot()
        for queue in tuple(self.listeners):
            if queue.qsize() > 50:
                continue
            queue.put_nowait(snapshot)

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        for task in self.tasks:
            task.cancel()
        for close in (
            lambda: self.sdk.agent_sessions.close(id=self.chat_id),
            lambda: self.sdk.sessions.close(id=self.chat_id),
        ):
            try:
                await close()
            except ApiError:
                pass
        if self.environment_id:
            try:
                await self.sdk.environments.close(environment_id=self.environment_id)
            except ApiError:
                pass


async def refresh_cell(sdk: Querio, notebook_id: str, cell_id: str, datasources: list[str]) -> dict[str, Any]:
    environment = await sdk.environments.create(body={}, wait=True)
    environment_id = environment["id"]
    session_id = f"refresh-{uuid.uuid4().hex[:12]}"
    try:
        await sdk.sessions.open(body={
            "id": session_id, "notebookId": notebook_id, "environmentId": environment_id,
            "config": {"datasourceSlugs": datasources},
        }, wait=True)
        accepted = await sdk.sessions.execute(
            id=session_id, body={"type": "run-all", "data": {"cacheMode": "no-cache"}}
        )
        run_id = accepted.get("runId")
        async with asyncio.timeout(300):
            while True:
                executions = await sdk.sessions.list_executions(id=session_id, order="desc", limit=10)
                run = next((item for item in executions["items"] if item["id"] == run_id), None)
                if run and run["status"] in TERMINAL:
                    break
                await asyncio.sleep(1.5)
        if run["status"] != "completed":
            raise RuntimeError(run.get("error") or f"Refresh {run['status']}")
        cell = next((c for c in shape_cells(run.get("output")) if c["cellId"] == cell_id), None)
        if not cell:
            raise LookupError("The saved cell is no longer in the notebook.")
        return {"cell": cell, "runId": run_id}
    finally:
        try:
            await sdk.sessions.close(id=session_id)
        except ApiError:
            pass
        try:
            await sdk.environments.close(environment_id=environment_id)
        except ApiError:
            pass
