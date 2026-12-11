# Querio embedded example

An example of embedding Querio's AI data analysis in your own product with the Querio Python SDK. It is a small internal analytics app for a fictional company, Acme Co: a FastAPI backend that talks to Querio, and a React + Vite frontend.

## What it shows

- Ask a question in plain language and stream the agent's progress while it works.
- Show results as tables and charts, with the SQL that produced them.
- Ask follow-up questions in the same conversation.
- Cancel a running turn.
- Export a full table as CSV, TSV or JSON.
- Save a result and refresh it later by re-running its notebook, without the agent.
- Per-user monthly quotas and usage attribution, kept in the app's own SQLite database.
- An admin screen with usage per user and department, quota alerts and an export audit log.

The user switcher in the top bar lets you act as any of the example users. There is no login; your product would use its own authentication instead.

## Role-based data access

Use one Querio group per access level. Each group holds its own database credential and contains one service account. Your app decides which service account's client ID and secret to use for a given user. The service account used for a request determines which database credential, and therefore which data, the agent can reach.

This example uses a single service account for every user. To add access levels, keep one `Querio` client per service account and pick the client from the user's role.

## Prerequisites

- A Querio workspace with a connected datasource.
- A service account client ID and secret for that workspace.
- An install token for `packages.querio.ai`, from your Querio contact.
- Python 3.12+, [uv](https://docs.astral.sh/uv/), Node 20+ and pnpm.

## Setup

```bash
cp .env.example .env
```

Fill in `.env`:

| Variable | Meaning |
| --- | --- |
| `QUERIO_API_URL` | Querio API base URL |
| `QUERIO_WORKSPACE_ID` | Your workspace ID |
| `QUERIO_DATASOURCES` | Comma-separated datasource slugs the agent may query |
| `QUERIO_CLIENT_ID`, `QUERIO_CLIENT_SECRET` | Service account credentials |
| `QUERIO_MODEL` | Optional model ID; the workspace default is used when empty |
| `APP_SEED_HISTORY` | `true` fills the usage screens with fake past activity; set `false` to start empty |

Install the backend. The SDK comes from Querio's private package index:

```bash
cd backend
export UV_INDEX_QUERIO_USERNAME=token
export UV_INDEX_QUERIO_PASSWORD=$QUERIO_INSTALL_TOKEN
uv sync
```

Install the frontend:

```bash
cd frontend
pnpm install
```

## Make it yours

`backend/seed.json` holds the example users (departments, roles, monthly quotas) and the suggested questions per department. Replace the questions with questions about your own data. The users and fake history are written to `backend/app.db` on first start; delete that file after editing `seed.json`.

## Run

Backend on http://127.0.0.1:8010:

```bash
cd backend
uv run --env-file ../.env uvicorn app:app --host 127.0.0.1 --port 8010
```

Frontend on http://127.0.0.1:5173 (proxies `/api` to the backend):

```bash
cd frontend
pnpm dev
```

## Tests

```bash
cd backend
uv run pytest
```

## Code map

- `backend/app.py`: HTTP API, users, quotas, saved results and exports.
- `backend/runtime.py`: one Querio notebook, environment and agent session per conversation; event streaming, cancel, table export and refresh.
- `backend/store.py`: SQLite storage and usage statistics.
- `frontend/src/`: React screens for chat, dashboard, saved results, admin and analytics.

## SDK docs

https://docs.querio.ai/embed/sdk
