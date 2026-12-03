# DocuMind contributor guide

DocuMind is a workspace for document ingestion and retrieval-augmented chat. It ships a React frontend, an async FastAPI API, and a Kafka indexing worker.

## Code map

- `backend/app/main.py` wires the API and its lifespan. Versioned routes live in `backend/app/api/v1/` under `/api/v1`. Reuse the dependencies in `backend/app/api/deps.py` and the Pydantic contracts in `backend/app/schemas/`.
- Business logic lives in `backend/app/services/`. Database queries live in `backend/app/repositories/`, SQLAlchemy models in `backend/app/models/`, and Alembic revisions in `backend/alembic/versions/`.
- `backend/app/worker.py` consumes Kafka events and indexes uploads. Parsing, chunking, embeddings, and upload storage live in `backend/app/ingestion/`. Retrieval, prompts, and web search helpers live in `backend/app/rag/`.
- `backend/tests/unit/` contains the pytest suite. Reuse its fixtures and dependency overrides to keep tests independent of live services and API keys.
- `frontend/` contains the Vite and React app. `frontend/src/api.ts` defines the HTTP and SSE client. Run `npm ci` and `npm run build` from `frontend/` to verify changes.

## Development and checks

Use Python 3.12 or newer and `uv`. Run these commands from `backend/`, as CI does.

```sh
uv sync --frozen
uv run ruff check .
uv run ruff format --check .
uv run mypy app
uv run pytest -v
```

Use `uv run pytest tests/unit/<file>.py` for focused checks. Follow Ruff's formatting and import rules and annotate function parameters and return types in `app/`. When dependencies change, update `backend/pyproject.toml` and `backend/uv.lock` together.

## Running locally

1. If the repository root has no `.env`, copy `.env.example` to `.env`. Replace the placeholder password and JWT secret. Keep `POSTGRES_PASSWORD` and the password in `DATABASE_URL` in sync. The embedding and chat clients use local fakes when `OPENAI_API_KEY` is empty.
2. From the repository root, run `docker compose up -d --wait postgres redis kafka`.
3. From `backend/`, export `DATABASE_URL` for the local Compose database using `localhost:5434` and run `uv run alembic upgrade head`. Alembic reads the exported variable directly. Keep the Compose `.env` URL pointed at `postgres:5432` for containers.
4. From the repository root, run `docker compose up --build -d`. The workspace opens at `http://localhost:8080`. The API listens at `http://localhost:8000` and serves OpenAPI docs at `/docs`. The API and worker share the uploads volume.

For host-run development, start `uv run uvicorn app.main:app --reload` and `uv run python -m app.worker` in separate terminals from `backend/`. Set the host database URL and use `localhost:6379` for Redis and `localhost:9094` for Kafka. Both processes use `backend/data/` for uploads.

For schema changes, add an Alembic revision alongside the model change. CI runs `uv run alembic upgrade head` followed by `uv run alembic check` on a fresh PostgreSQL 17 database with pgvector. Use a disposable local database to verify a migration from scratch.
