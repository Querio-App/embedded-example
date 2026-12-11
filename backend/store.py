from __future__ import annotations

import json
import random
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).with_name("app.db")

SCHEMA = """
create table if not exists users (
  id text primary key, name text not null, email text not null, title text not null,
  department text not null, role text not null, monthly_quota integer not null
);
create table if not exists chats (
  id text primary key, user_id text not null, title text not null, created_at text not null
);
create table if not exists queries (
  id text primary key, user_id text not null, chat_id text, run_id text, prompt text not null,
  status text not null, rows integer, started_at text not null, completed_at text,
  input_tokens integer, output_tokens integer, model text, sql text, seeded integer not null default 0
);
create table if not exists saved (
  id text primary key, user_id text not null, title text not null, notebook_id text not null,
  cell_id text not null, kind text not null, created_at text not null, refreshed_at text, snapshot text
);
create table if not exists exports (
  id integer primary key autoincrement, user_id text not null, query_id text, cell_id text,
  format text not null, rows integer, at text not null
);
"""

SEED = json.loads(Path(__file__).with_name("seed.json").read_text())
USER_FIELDS = ("id", "name", "email", "title", "department", "role", "monthly_quota")


def questions(department: str) -> list[str]:
    return SEED["questions"].get(department, [])


def now() -> datetime:
    return datetime.now(UTC)


def iso(value: datetime) -> str:
    return value.isoformat()


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, check_same_thread=False)
    connection.row_factory = sqlite3.Row
    connection.executescript(SCHEMA)
    return connection


def seed(connection: sqlite3.Connection, history: bool) -> None:
    if connection.execute("select count(*) from users").fetchone()[0]:
        return
    connection.executemany(
        "insert into users values (?,?,?,?,?,?,?)", [tuple(u[field] for field in USER_FIELDS) for u in SEED["users"]]
    )
    if history:
        seed_history(connection)
    connection.commit()


def seed_history(connection: sqlite3.Connection) -> None:
    rng = random.Random(7)
    end = now()
    weights = {"admin": 1.4, "user": 1.0}
    rows = []
    for user in SEED["users"]:
        user_id, role, prompts = user["id"], user["role"], questions(user["department"])
        if not prompts:
            continue
        for day in range(365):
            date = end - timedelta(days=day)
            if date.weekday() >= 5 and rng.random() < 0.85:
                continue
            growth = 0.35 + 0.65 * (1 - day / 365)
            for _ in range(rng.choices([0, 1, 2, 3], weights=[4, 4, 2, 1])[0]):
                if rng.random() > growth * weights[role]:
                    continue
                hour = min(18, max(7, int(rng.gauss(11.5, 2.6))))
                started = date.replace(hour=hour, minute=rng.randrange(60), second=rng.randrange(60), microsecond=0)
                if started > end:
                    continue
                status = rng.choices(["completed", "failed", "cancelled"], weights=[95, 3, 2])[0]
                duration = max(8.0, rng.gauss(38, 14))
                rows.append((
                    f"seed_{len(rows)}", user_id, None, None, rng.choice(prompts), status,
                    rng.randint(1, 40) if status == "completed" else 0, iso(started),
                    iso(started + timedelta(seconds=duration)), rng.randint(8000, 40000),
                    rng.randint(300, 2500), "claude-sonnet-5-5", None, 1,
                ))
    connection.executemany(
        "insert into queries values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows
    )


def users(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    return [dict(row) for row in connection.execute("select * from users order by name")]


def user(connection: sqlite3.Connection, user_id: str) -> dict[str, Any] | None:
    row = connection.execute("select * from users where id = ?", (user_id,)).fetchone()
    return dict(row) if row else None


def month_start(value: datetime) -> datetime:
    return value.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def used_this_month(connection: sqlite3.Connection, user_id: str) -> int:
    return connection.execute(
        "select count(*) from queries where user_id = ? and started_at >= ? and status != 'failed'",
        (user_id, iso(month_start(now()))),
    ).fetchone()[0]


def quota(connection: sqlite3.Connection, person: dict[str, Any]) -> dict[str, Any]:
    used = used_this_month(connection, person["id"])
    start = month_start(now())
    resets = (start + timedelta(days=32)).replace(day=1)
    return {
        "limit": person["monthly_quota"],
        "used": used,
        "remaining": max(0, person["monthly_quota"] - used),
        "percent": round(100 * used / person["monthly_quota"]) if person["monthly_quota"] else 0,
        "resetsAt": iso(resets),
    }


def insert_chat(connection: sqlite3.Connection, chat_id: str, user_id: str, title: str) -> None:
    connection.execute("insert into chats values (?,?,?,?)", (chat_id, user_id, title, iso(now())))
    connection.commit()


def chats(connection: sqlite3.Connection, user_id: str) -> list[dict[str, Any]]:
    return [
        dict(row)
        for row in connection.execute(
            "select * from chats where user_id = ? order by created_at desc limit 30", (user_id,)
        )
    ]


def chat(connection: sqlite3.Connection, chat_id: str) -> dict[str, Any] | None:
    row = connection.execute("select * from chats where id = ?", (chat_id,)).fetchone()
    return dict(row) if row else None


def insert_query(connection: sqlite3.Connection, query_id: str, user_id: str, chat_id: str, prompt: str) -> None:
    connection.execute(
        "insert into queries (id, user_id, chat_id, prompt, status, started_at) values (?,?,?,?,?,?)",
        (query_id, user_id, chat_id, prompt, "pending", iso(now())),
    )
    connection.commit()


def update_query(connection: sqlite3.Connection, query_id: str, **fields: Any) -> None:
    if not fields:
        return
    names = ", ".join(f"{name} = ?" for name in fields)
    connection.execute(f"update queries set {names} where id = ?", (*fields.values(), query_id))
    connection.commit()


def query(connection: sqlite3.Connection, query_id: str) -> dict[str, Any] | None:
    row = connection.execute("select * from queries where id = ?", (query_id,)).fetchone()
    return dict(row) if row else None


def chat_queries(connection: sqlite3.Connection, chat_id: str) -> list[dict[str, Any]]:
    return [
        dict(row)
        for row in connection.execute("select * from queries where chat_id = ? order by started_at", (chat_id,))
    ]


def duration(row: dict[str, Any]) -> float | None:
    if not row.get("completed_at"):
        return None
    return (datetime.fromisoformat(row["completed_at"]) - datetime.fromisoformat(row["started_at"])).total_seconds()


def history(connection: sqlite3.Connection, user_id: str, limit: int = 12) -> list[dict[str, Any]]:
    rows = connection.execute(
        "select * from queries where user_id = ? order by started_at desc limit ?", (user_id, limit)
    )
    return [{**dict(row), "durationSeconds": duration(dict(row))} for row in rows]


def insert_saved(connection: sqlite3.Connection, saved_id: str, user_id: str, title: str,
                 notebook_id: str, cell_id: str, kind: str, snapshot: dict[str, Any]) -> None:
    connection.execute(
        "insert into saved values (?,?,?,?,?,?,?,?,?)",
        (saved_id, user_id, title, notebook_id, cell_id, kind, iso(now()), None, json.dumps(snapshot)),
    )
    connection.commit()


def saved(connection: sqlite3.Connection, user_id: str) -> list[dict[str, Any]]:
    rows = connection.execute("select * from saved where user_id = ? order by created_at desc", (user_id,))
    return [{**dict(row), "snapshot": json.loads(row["snapshot"]) if row["snapshot"] else None} for row in rows]


def saved_one(connection: sqlite3.Connection, saved_id: str) -> dict[str, Any] | None:
    row = connection.execute("select * from saved where id = ?", (saved_id,)).fetchone()
    if not row:
        return None
    return {**dict(row), "snapshot": json.loads(row["snapshot"]) if row["snapshot"] else None}


def update_saved(connection: sqlite3.Connection, saved_id: str, snapshot: dict[str, Any]) -> None:
    connection.execute(
        "update saved set snapshot = ?, refreshed_at = ? where id = ?", (json.dumps(snapshot), iso(now()), saved_id)
    )
    connection.commit()


def delete_saved(connection: sqlite3.Connection, saved_id: str, user_id: str) -> None:
    connection.execute("delete from saved where id = ? and user_id = ?", (saved_id, user_id))
    connection.commit()


def record_export(connection: sqlite3.Connection, user_id: str, query_id: str | None, cell_id: str | None,
                  format: str, rows: int | None) -> None:
    connection.execute(
        "insert into exports (user_id, query_id, cell_id, format, rows, at) values (?,?,?,?,?,?)",
        (user_id, query_id, cell_id, format, rows, iso(now())),
    )
    connection.commit()


def audit(connection: sqlite3.Connection, limit: int = 50) -> list[dict[str, Any]]:
    rows = connection.execute(
        "select e.*, u.name from exports e join users u on u.id = e.user_id order by e.at desc limit ?", (limit,)
    )
    return [dict(row) for row in rows]


def dashboard(connection: sqlite3.Connection, person: dict[str, Any]) -> dict[str, Any]:
    start = iso(month_start(now()))
    month_rows = [
        dict(row)
        for row in connection.execute(
            "select * from queries where user_id = ? and started_at >= ?", (person["id"], start)
        )
    ]
    durations = [d for d in (duration(row) for row in month_rows) if d is not None]
    saved_count = connection.execute("select count(*) from saved where user_id = ?", (person["id"],)).fetchone()[0]
    return {
        "queriesThisMonth": len(month_rows),
        "quota": quota(connection, person),
        "savedQueries": saved_count,
        "avgResponseSeconds": round(sum(durations) / len(durations), 1) if durations else None,
        "history": history(connection, person["id"]),
    }


def range_start(range_key: str) -> tuple[datetime, datetime]:
    current = now()
    if range_key == "today":
        return current.replace(hour=0, minute=0, second=0, microsecond=0), current
    if range_key == "7d":
        return current - timedelta(days=7), current
    if range_key == "month":
        return month_start(current), current
    if range_key == "prev":
        end = month_start(current)
        return month_start(end - timedelta(days=1)), end
    if range_key == "12m":
        return current - timedelta(days=365), current
    return current - timedelta(days=30), current


def admin(connection: sqlite3.Connection) -> dict[str, Any]:
    start_month = iso(month_start(now()))
    start_30 = iso(now() - timedelta(days=30))
    people = users(connection)
    month_counts = dict(connection.execute(
        "select user_id, count(*) from queries where started_at >= ? group by user_id", (start_month,)
    ).fetchall())
    active = connection.execute(
        "select count(distinct user_id) from queries where started_at >= ?", (start_30,)
    ).fetchone()[0]
    rows = []
    for person in people:
        person_quota = quota(connection, person)
        rows.append({**person, "quota": person_quota, "queriesThisMonth": month_counts.get(person["id"], 0)})
    alerts = sorted(
        [row for row in rows if row["quota"]["percent"] >= 75], key=lambda row: -row["quota"]["percent"]
    )
    by_department = connection.execute(
        "select u.department, count(*) from queries q join users u on u.id = q.user_id "
        "where q.started_at >= ? group by u.department order by 2 desc", (start_month,)
    ).fetchall()
    total_month = sum(month_counts.values())
    return {
        "totalUsers": len(people),
        "activeUsers30d": active,
        "queriesThisMonth": total_month,
        "avgQueriesPerUser": round(total_month / len(people), 1) if people else None,
        "users": rows,
        "alerts": [{"name": row["name"], "percent": row["quota"]["percent"]} for row in alerts],
        "byDepartment": [{"department": name, "queries": count} for name, count in by_department],
        "audit": audit(connection, 20),
    }


def analytics(connection: sqlite3.Connection, range_key: str) -> dict[str, Any]:
    start, end = range_start(range_key)
    rows = [
        dict(row)
        for row in connection.execute(
            "select * from queries where started_at >= ? and started_at < ?", (iso(start), iso(end))
        )
    ]
    outcomes = {"completed": 0, "failed": 0, "cancelled": 0, "running": 0}
    for row in rows:
        key = row["status"] if row["status"] in outcomes else "running"
        outcomes[key] += 1
    finished = outcomes["completed"] + outcomes["failed"] + outcomes["cancelled"]
    heatmap = [[0] * 24 for _ in range(7)]
    for row in rows:
        started = datetime.fromisoformat(row["started_at"])
        heatmap[started.weekday()][started.hour] += 1
    frequent: dict[str, int] = {}
    for row in rows:
        frequent[row["prompt"]] = frequent.get(row["prompt"], 0) + 1
    trend_start = month_start(now() - timedelta(days=334))
    trend: dict[str, int] = {}
    cursor = trend_start
    for _ in range(12):
        trend[cursor.strftime("%Y-%m")] = 0
        cursor = (cursor + timedelta(days=32)).replace(day=1)
    for (started,) in connection.execute("select started_at from queries where started_at >= ?", (iso(trend_start),)):
        key = started[:7]
        if key in trend:
            trend[key] += 1
    durations = [d for d in (duration(row) for row in rows) if d is not None]
    return {
        "range": range_key,
        "from": iso(start),
        "to": iso(end),
        "totalQueries": len(rows),
        "allTimeQueries": connection.execute("select count(*) from queries").fetchone()[0],
        "activeUsers": len({row["user_id"] for row in rows}),
        "successRate": round(100 * outcomes["completed"] / finished, 1) if finished else None,
        "avgResponseSeconds": round(sum(durations) / len(durations), 1) if durations else None,
        "outcomes": outcomes,
        "trend": [{"month": key, "queries": value} for key, value in trend.items()],
        "heatmap": heatmap,
        "frequent": [
            {"prompt": prompt, "count": count}
            for prompt, count in sorted(frequent.items(), key=lambda item: -item[1])[:6]
        ],
        "tokens": {
            "input": sum(row["input_tokens"] or 0 for row in rows),
            "output": sum(row["output_tokens"] or 0 for row in rows),
        },
        "seededRows": sum(row["seeded"] for row in rows),
    }
