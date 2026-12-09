import json
import os
import re
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from prometheus_client.parser import text_string_to_metric_families

pytestmark = pytest.mark.docker
BACKEND_DIR = Path(__file__).resolve().parents[2]


@contextmanager
def run_service(
    name: str, env: dict[str, str], logfile: Path
) -> Iterator[subprocess.Popen[bytes]]:
    with logfile.open("wb") as output:
        process = subprocess.Popen(
            [sys.executable, "-m", "tests.docker.run_service", name],
            cwd=BACKEND_DIR,
            env=env,
            stdout=output,
            stderr=subprocess.STDOUT,
        )
        try:
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)


def wait_for_api(process: subprocess.Popen[bytes], log: Path) -> str:
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline and process.poll() is None:
        match = re.search(
            r"Uvicorn running on (http://127\.0\.0\.1:\d+)", log.read_text()
        )
        if match:
            return match.group(1)
        time.sleep(0.1)
    pytest.fail(f"API did not start:\n{log.read_text()}")


@pytest.fixture
def live_app(
    tmp_path: Path, postgres_url: str, redis_url: str, kafka_url: str
) -> Iterator[httpx.Client]:
    env = {
        **os.environ,
        "DATABASE_URL": postgres_url,
        "REDIS_URL": redis_url,
        "KAFKA_BOOTSTRAP_SERVERS": kafka_url,
        "KAFKA_CONSUMER_GROUP": "documind-e2e",
        "KAFKA_AUTO_OFFSET_RESET": "earliest",
        "JWT_SECRET_KEY": "test-e2e-secret-with-at-least-32-bytes",
        "JWT_ALGORITHM": "HS256",
        "OPENAI_API_KEY": "",
        "TAVILY_API_KEY": "",
        "ANSWER_CACHE_TTL_SECONDS": "3600",
        "EMBEDDING_DIMENSIONS": "1536",
        "WORKER_METRICS_PORT": "0",
        "DOCUMIND_TEST_UPLOADS": str(tmp_path / "uploads"),
    }
    api_log = tmp_path / "api.log"
    worker_log = tmp_path / "worker.log"
    with (
        run_service("worker", env, worker_log),
        run_service("api", env, api_log) as api,
    ):
        with httpx.Client(
            base_url=wait_for_api(api, api_log), timeout=15, trust_env=False
        ) as client:
            yield client


def register_and_login(client: httpx.Client) -> dict[str, str]:
    email = f"documind-{uuid4().hex}@example.com"
    password = "Local-Test-Password-93"
    registration = client.post(
        "/api/v1/auth/register", json={"email": email, "password": password}
    )
    assert registration.status_code == 201, registration.text
    session = client.post(
        "/api/v1/auth/login", data={"username": email, "password": password}
    )
    session.raise_for_status()
    return {"Authorization": f"Bearer {session.json()['access_token']}"}


def wait_for_document(client: httpx.Client, url: str, headers: dict[str, str]) -> None:
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        response = client.get(url, headers=headers)
        response.raise_for_status()
        document = response.json()
        assert document["status"] != "failed", document["error"]
        if document["status"] == "ready":
            assert document["chunk_count"] > 0
            return
        time.sleep(0.2)
    pytest.fail(f"Worker did not index {url}; last status: {document['status']}")


def test_upload_index_and_cite_document(live_app: httpx.Client, tmp_path: Path) -> None:
    initial_questions = usage_counts(live_app)["documind_site_questions_total"]
    owner = register_and_login(live_app)
    outsider = register_and_login(live_app)
    phrase = "При ответе HTTP 429 используйте заголовок Retry-After."
    upload = live_app.post(
        "/api/v1/documents/upload",
        headers=owner,
        files={
            "file": (
                "limits.md",
                f"# Ограничения\n\n{phrase}".encode(),
                "text/markdown",
            )
        },
    )
    assert upload.status_code == 201, upload.text
    request_id = upload.headers["X-Request-ID"]
    document_id = upload.json()["id"]
    document_url = f"/api/v1/documents/{document_id}"
    wait_for_document(live_app, document_url, owner)
    assert live_app.get(document_url, headers=outsider).status_code == 404

    conversation = live_app.post("/api/v1/conversations", headers=owner)
    conversation.raise_for_status()
    conversation_url = f"/api/v1/conversations/{conversation.json()['id']}"
    with live_app.stream(
        "POST",
        f"{conversation_url}/messages",
        headers=owner,
        json={"question": "HTTP 429", "document_ids": [document_id]},
    ) as response:
        response.raise_for_status()
        assert response.headers["content-type"].startswith("text/event-stream")
        event_type = ""
        events = []
        for line in response.iter_lines():
            if line.startswith("event:"):
                event_type = line.removeprefix("event:").strip()
            elif line.startswith("data:"):
                events.append((event_type, json.loads(line.removeprefix("data:"))))

    assert not [data for event, data in events if event == "error"]
    assert events[-1][0] == "done"
    assert events[-1][1]["citations"] == [1]
    chunks = [data for event, data in events if event == "token"]
    assert "[1]" in "".join(chunk["text"] for chunk in chunks)
    [source] = [item for event, data in events if event == "sources" for item in data]
    assert source["document_id"] == document_id
    assert phrase in source["content"]
    assert source["heading_path"] == "Ограничения"

    saved = live_app.get(conversation_url, headers=owner)
    saved.raise_for_status()
    answer = saved.json()["messages"][-1]
    assert answer["id"] == events[-1][1]["message_id"]
    assert answer["citations"][0]["chunk_id"] == source["chunk_id"]
    assert answer["feedback"] is None

    feedback_url = f"{conversation_url}/messages/{answer['id']}/feedback"
    assert (
        live_app.put(
            feedback_url, headers=outsider, json={"feedback": "up"}
        ).status_code
        == 404
    )
    question_id = saved.json()["messages"][0]["id"]
    assert (
        live_app.put(
            f"{conversation_url}/messages/{question_id}/feedback",
            headers=owner,
            json={"feedback": "up"},
        ).status_code
        == 404
    )
    assert live_app.put(feedback_url, headers=owner, json={}).status_code == 422
    for vote in ("up", "up", "down"):
        response = live_app.put(feedback_url, headers=owner, json={"feedback": vote})
        response.raise_for_status()
        assert response.json() == {"feedback": vote}

    assert (
        live_app.get(conversation_url, headers=owner).json()["messages"][-1]["feedback"]
        == "down"
    )
    stats = live_app.get("/api/v1/auth/me", headers=owner).json()
    assert (
        stats["questions_count"],
        stats["positive_ratings"],
        stats["negative_ratings"],
    ) == (1, 0, 1)
    outsider_stats = live_app.get("/api/v1/auth/me", headers=outsider).json()
    assert outsider_stats["negative_ratings"] == 0
    assert live_app.put(
        feedback_url, headers=owner, json={"feedback": None}
    ).json() == {"feedback": None}
    assert (
        live_app.get("/api/v1/auth/me", headers=owner).json()["negative_ratings"] == 0
    )

    api_events = [
        json.loads(line)
        for line in (tmp_path / "api.log").read_text().splitlines()
        if line.startswith("{")
    ]
    worker_events = [
        json.loads(line)
        for line in (tmp_path / "worker.log").read_text().splitlines()
        if line.startswith("{")
    ]
    queued = next(event for event in api_events if event["event"] == "document_queued")
    finished = next(
        event for event in worker_events if event["event"] == "index_finished"
    )
    assert queued["request_id"] == finished["request_id"] == request_id
    assert queued["document_id"] == finished["document_id"] == document_id
    assert queued["event_id"] == finished["event_id"]
    assert finished["outcome"] == "ready"

    before_delete = usage_counts(live_app)
    assert before_delete["documind_site_questions_total"] == initial_questions + 1
    assert live_app.delete(conversation_url, headers=owner).status_code == 204
    assert usage_counts(live_app) == before_delete


def usage_counts(client: httpx.Client) -> dict[str, int]:
    response = client.get("/metrics/usage")
    response.raise_for_status()
    return {
        sample.name: int(sample.value)
        for family in text_string_to_metric_families(response.text)
        for sample in family.samples
    }


def test_site_metrics_deduplicate_browser_visits(live_app: httpx.Client) -> None:
    before = usage_counts(live_app)
    first, second = uuid4(), uuid4()
    for visitor_id in (first, first, second):
        response = live_app.post(
            "/api/v1/analytics/visits", json={"visitor_id": str(visitor_id)}
        )
        assert response.status_code == 204, response.text

    register_and_login(live_app)
    after = usage_counts(live_app)
    assert after["documind_site_visitors"] == before["documind_site_visitors"] + 2
    assert (
        after["documind_site_visitors_today"]
        == before["documind_site_visitors_today"] + 2
    )
    assert after["documind_site_accounts"] == before["documind_site_accounts"] + 1
    assert (
        after["documind_site_questions_total"]
        == before["documind_site_questions_total"]
    )
    assert str(first) not in live_app.get("/metrics/usage").text
