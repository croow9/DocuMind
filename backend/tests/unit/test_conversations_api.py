import asyncio
import json
from collections.abc import AsyncGenerator, Iterator
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi.sse import ServerSentEvent
from starlette.testclient import TestClient
from starlette.types import Message, Scope

from app.api.deps import get_cache, get_current_user, get_web_profiles
from app.api.rate_limit import CHAT_PER_MINUTE, WEB_PER_DAY, WEB_PER_MINUTE
from app.api.v1.conversations import get_chat_service
from app.core.cache import InMemoryCache
from app.core.config import settings
from app.core.metrics import API_REGISTRY
from app.main import app
from app.rag.llm import FakeChat
from app.rag.prompt import NO_WEB_ANSWER_TEXT
from app.rag.web_profiles import WebProfile, WebProfiles
from app.schemas.chat import TokenData
from app.schemas.search import RetrievedChunk
from app.services.answer_cache import AnswerCache
from app.services.chat_service import ChatService

MESSAGE_ID = uuid4()

PROFILES = WebProfiles(
    [
        WebProfile(name="backend", title="Backend", domains=("docs.python.org",)),
        WebProfile(
            name="analyst",
            title="Аналитик",
            description="BPMN и спецификации",
            domains=("docs.camunda.io", "omg.org"),
        ),
    ],
    default="backend",
)


def make_service(conversation_exists: bool) -> ChatService:
    service = ChatService(
        AsyncMock(), AsyncMock(), FakeChat(reply="Ответ [1]."), AsyncMock(), PROFILES
    )
    service.conversations = AsyncMock()
    service.conversations.get_by_id.return_value = (
        AsyncMock(id=uuid4()) if conversation_exists else None
    )
    service.messages = AsyncMock()
    service.messages.last_messages.return_value = []
    service.search.search.return_value = []
    service.web.search.return_value = []
    service._save_answer = AsyncMock(return_value=MESSAGE_ID)  # type: ignore[method-assign]
    return service


@pytest.fixture
def client_for() -> Iterator[object]:
    def build(service: ChatService, cache: InMemoryCache | None = None) -> TestClient:
        # один пользователь на клиента: счётчики ограничения привязаны к нему
        user = SimpleNamespace(id=uuid4())
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[get_chat_service] = lambda: service
        app.dependency_overrides[get_web_profiles] = lambda: PROFILES
        # без lifespan app.state.cache нет: ограничителю подставляем кэш в памяти
        shared_cache = cache or InMemoryCache()  # один на клиента, не на запрос
        app.dependency_overrides[get_cache] = lambda: shared_cache
        return TestClient(app)

    yield build
    app.dependency_overrides.clear()


def test_unknown_conversation_gives_real_404_not_a_stream(client_for) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=False))

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages", json={"question": "как?"}
    )

    # внутри потока HTTPException дал бы 200 и пустой поток: проверки идут раньше
    assert response.status_code == 404
    assert response.json() == {"detail": "Диалог не найден"}
    assert response.headers["content-type"].startswith("application/json")


def test_valid_question_is_answered_with_an_event_stream(client_for) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=True))

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages", json={"question": "как?"}
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    lines = response.text.splitlines()
    events = [
        line.removeprefix("event: ") for line in lines if line.startswith("event:")
    ]
    assert events[0] == "sources"
    assert events[-1] == "done"
    assert f'"message_id":"{MESSAGE_ID}"' in response.text


def test_http_200_with_sse_error_is_measured_as_a_failed_stream(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_service(conversation_exists=True)
    service.search.search.side_effect = RuntimeError("Поиск недоступен")
    client = client_for(service)
    sample = "documind_chat_streams_total"
    labels = {"mode": "documents", "cache": "bypass", "outcome": "error"}
    before = API_REGISTRY.get_sample_value(sample, labels) or 0
    conversation_id = uuid4()

    response = client.post(
        f"/api/v1/conversations/{conversation_id}/messages", json={"question": "как?"}
    )
    metrics = client.get("/metrics")

    assert response.status_code == 200 and "event: error" in response.text
    assert metrics.status_code == 200
    assert API_REGISTRY.get_sample_value(sample, labels) == before + 1
    assert (
        'route="/conversations/{conversation_id}/messages",status="200"' in metrics.text
    )
    assert str(conversation_id) not in metrics.text


async def test_disconnect_after_first_text_counts_as_cancelled(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_service(conversation_exists=True)
    client_for(service)
    disconnected = asyncio.Event()

    async def stream(*args: object) -> AsyncGenerator[ServerSentEvent, None]:
        yield ServerSentEvent(event="token", data=TokenData(text="Ответ"))
        await asyncio.Event().wait()

    service.answer = stream
    scope: Scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "method": "POST",
        "path": f"/api/v1/conversations/{uuid4()}/messages",
        "headers": [(b"content-type", b"application/json")],
        "query_string": b"",
    }

    async def request_messages() -> AsyncGenerator[Message, None]:
        yield {"type": "http.request", "body": b'{"question":"Example"}'}
        await disconnected.wait()
        yield {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        if (
            message["type"] == "http.response.body"
            and b"event: token" in message["body"]
        ):
            disconnected.set()

    sample = "documind_chat_streams_total"
    labels = {"mode": "documents", "cache": "bypass", "outcome": "cancelled"}
    before = API_REGISTRY.get_sample_value(sample, labels) or 0
    first_text_labels = {"mode": "documents", "cache": "bypass"}
    first_text_sample = "documind_chat_first_text_seconds_count"
    first_text_before = (
        API_REGISTRY.get_sample_value(first_text_sample, first_text_labels) or 0
    )

    await asyncio.wait_for(app(scope, request_messages().__anext__, send), timeout=3)

    assert disconnected.is_set()
    assert API_REGISTRY.get_sample_value(sample, labels) == before + 1
    assert (
        API_REGISTRY.get_sample_value(first_text_sample, first_text_labels)
        == first_text_before + 1
    )
    assert (
        API_REGISTRY.get_sample_value("documind_chat_active", {"mode": "documents"})
        == 0
    )


@pytest.mark.parametrize(
    "body",
    [
        {"question": "   "},
        {"question": "x" * 2001},
        {"question": "как?", "document_ids": []},
        {"question": "как?", "лишнее": 1},
    ],
)
def test_invalid_question_is_rejected_before_any_work(client_for, body: dict) -> None:  # type: ignore[no-untyped-def,type-arg]
    service = make_service(conversation_exists=True)
    client = client_for(service)

    response = client.post(f"/api/v1/conversations/{uuid4()}/messages", json=body)

    assert response.status_code == 422
    service.messages.create.assert_not_awaited()


@pytest.mark.parametrize("query", ["limit=0", "limit=101", "offset=-1", "limit=abc"])
def test_list_rejects_bad_pagination(client_for, query: str) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=True))

    assert client.get(f"/api/v1/conversations?{query}").status_code == 422


@pytest.mark.parametrize(
    "body", [{"title": ""}, {"title": "   "}, {"title": "x" * 256}, {"name": "x"}]
)
def test_create_rejects_invalid_title(client_for, body: dict) -> None:  # type: ignore[no-untyped-def,type-arg]
    client = client_for(make_service(conversation_exists=True))

    assert client.post("/api/v1/conversations", json=body).status_code == 422


def test_web_search_cannot_be_combined_with_document_ids(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_service(conversation_exists=True)
    client = client_for(service)

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages",
        json={"question": "как?", "web_search": True, "document_ids": [str(uuid4())]},
    )

    assert response.status_code == 422
    service.messages.create.assert_not_awaited()


def test_web_search_question_is_streamed_from_web_not_from_documents(
    client_for,
) -> None:  # type: ignore[no-untyped-def]
    service = make_service(conversation_exists=True)
    client = client_for(service)

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages",
        json={"question": "как?", "web_search": True},
    )

    assert response.status_code == 200
    assert NO_WEB_ANSWER_TEXT in response.text
    # по HTTP клиент видит этапы как события потока
    assert "event: status" in response.text
    assert response.text.index("event: status") < response.text.index("event: sources")
    service.search.search.assert_not_awaited()


def test_unknown_web_profile_gives_real_404_not_a_stream(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_service(conversation_exists=True)
    client = client_for(service)

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages",
        json={"question": "как?", "web_search": True, "web_profile": "nope"},
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Профиль не найден"}
    service.messages.create.assert_not_awaited()


def test_web_profile_without_web_search_is_rejected(client_for) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=True))

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages",
        json={"question": "как?", "web_profile": "analyst"},
    )

    assert response.status_code == 422


def test_profiles_endpoint_lists_public_choices_without_the_domains(client_for) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=True))
    app.dependency_overrides.pop(get_current_user)

    response = client.get("/api/v1/web-profiles")

    assert response.status_code == 200
    assert response.json() == [
        {
            "name": "backend",
            "title": "Backend",
            "description": "",
            "domains_count": 1,
            "is_default": True,
        },
        {
            "name": "analyst",
            "title": "Аналитик",
            "description": "BPMN и спецификации",
            "domains_count": 2,
            "is_default": False,
        },
    ]


def test_personal_list_of_someone_else_gives_real_404_not_a_stream(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_service(conversation_exists=True)
    service.user_profiles = AsyncMock()
    service.user_profiles.get_by_id.return_value = None
    client = client_for(service)

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages",
        json={
            "question": "как?",
            "web_search": True,
            "my_web_profile_id": str(uuid4()),
        },
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Список сайтов не найден"}
    service.messages.create.assert_not_awaited()


@pytest.mark.parametrize(
    "extra",
    [
        {},  # без web_search
        {"web_search": True, "web_profile": "analyst"},  # вместе с профилем из файла
        {
            "web_search": True,
            "document_ids": [str(uuid4())],
        },  # вместе со своими документами
    ],
)
def test_personal_list_with_conflicting_fields_is_rejected(client_for, extra) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=True))

    response = client.post(
        f"/api/v1/conversations/{uuid4()}/messages",
        json={"question": "как?", "my_web_profile_id": str(uuid4()), **extra},
    )

    assert response.status_code == 422


# --- ограничение частоты: сверх лимита 429 до сохранения вопроса


def ask(client, **body):  # type: ignore[no-untyped-def]
    return client.post(
        f"/api/v1/conversations/{uuid4()}/messages", json={"question": "как?", **body}
    )


def test_question_over_the_limit_is_429_and_is_not_saved(
    client_for, monkeypatch
) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(CHAT_PER_MINUTE, "limit", 2)
    service = make_service(conversation_exists=True)
    client = client_for(service)

    statuses = [ask(client).status_code for _ in range(3)]
    rejected = ask(client)

    assert statuses == [200, 200, 429]
    assert rejected.status_code == 429
    # настоящий ответ с JSON, а не поток; в заголовке сколько ждать
    assert rejected.headers["content-type"].startswith("application/json")
    assert rejected.headers["retry-after"] == "60"
    assert "Слишком много запросов" in rejected.json()["detail"]
    # вопросы сверх лимита не попали в историю диалога
    assert service.messages.create.await_count == 2


def test_web_questions_have_their_own_stricter_limit(client_for, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(WEB_PER_MINUTE, "limit", 1)
    service = make_service(conversation_exists=True)
    client = client_for(service)

    first = ask(client, web_search=True)
    second = ask(client, web_search=True)
    # обычные вопросы этого пользователя лимит интернета не трогает
    usual = ask(client)

    assert (first.status_code, second.status_code, usual.status_code) == (200, 429, 200)
    assert "по интернету" in second.json()["detail"]
    service.web.search.assert_awaited_once()


def test_daily_web_limit_says_how_long_to_wait_in_hours(
    client_for, monkeypatch
) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(WEB_PER_DAY, "limit", 1)
    client = client_for(make_service(conversation_exists=True))

    ask(client, web_search=True)
    rejected = ask(client, web_search=True)

    assert rejected.status_code == 429
    assert rejected.headers["retry-after"] == str(24 * 60 * 60)
    assert "24 ч" in rejected.json()["detail"]


def test_limit_does_not_hide_a_missing_conversation_from_other_users(
    client_for,
) -> None:  # type: ignore[no-untyped-def]
    # в пределах лимита проверки диалога работают как прежде
    client = client_for(make_service(conversation_exists=False))

    assert ask(client).status_code == 404


# --- кэш ответов и заголовок X-Cache


def make_cached_service() -> ChatService:
    """Сервис с настоящим кэшем ответов в памяти и одним найденным источником."""
    service = make_service(conversation_exists=True)
    service.answer_cache = AnswerCache(InMemoryCache(), 3600)
    service.documents = AsyncMock()
    service.documents.library_fingerprint.return_value = "1:2026-01-01T10:00:00+00:00"
    service.search.search.return_value = [
        RetrievedChunk(
            chunk_id=uuid4(),
            document_id=uuid4(),
            document_title="Руководство",
            heading_path=None,
            content="текст источника",
        )
    ]
    return service


def test_a_repeated_first_question_is_a_miss_then_a_hit(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_cached_service()
    client = client_for(service)
    labels = [
        {"mode": "documents", "cache": status, "outcome": "done"}
        for status in ("miss", "hit")
    ]
    metric = "documind_chat_streams_total"
    previous = [API_REGISTRY.get_sample_value(metric, label) or 0 for label in labels]

    first = ask(client)
    second = ask(client)

    assert first.headers["x-cache"] == "MISS"
    assert second.headers["x-cache"] == "HIT"
    assert service.search.search.await_count == 1  # второй раз поиск не нужен
    assert [API_REGISTRY.get_sample_value(metric, label) for label in labels] == [
        value + 1 for value in previous
    ]


def parse_stream(text: str) -> dict[str, object]:
    """Поток SSE как «источники, склеенный текст, итог»: число кусков текста не важно."""
    events: list[tuple[str, str]] = []
    for line in text.splitlines():
        if line.startswith("event: "):
            events.append((line.removeprefix("event: "), ""))
        elif line.startswith("data: ") and events:
            events[-1] = (events[-1][0], line.removeprefix("data: "))
    by_name = dict(events)
    tokens = [json.loads(data)["text"] for name, data in events if name == "token"]
    return {
        "sources": by_name["sources"],
        "text": "".join(tokens),
        "done": by_name["done"],
        "names": [name for name, _ in events if name != "token"],
    }


def test_a_hit_streams_the_same_answer_as_the_miss(client_for) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_cached_service())

    first, second = ask(client), ask(client)

    assert second.status_code == 200
    assert second.headers["content-type"].startswith("text/event-stream")
    # живой ответ приходит кусками, из кэша целым: сравниваем то, что видит читатель
    assert parse_stream(first.text) == parse_stream(second.text)
    assert parse_stream(second.text)["text"] == "Ответ [1]."


def test_the_header_is_set_on_the_event_stream_not_only_on_plain_answers(
    client_for,
) -> None:  # type: ignore[no-untyped-def]
    # заголовки уходят до первого события потока: проверяем и на MISS, и на HIT
    client = client_for(make_cached_service())

    responses = [ask(client), ask(client)]

    assert all(
        r.headers["content-type"].startswith("text/event-stream") for r in responses
    )
    assert [r.headers["x-cache"] for r in responses] == ["MISS", "HIT"]


def test_a_follow_up_question_bypasses_the_cache(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_cached_service()
    service.messages.last_messages.return_value = [
        SimpleNamespace(
            role=SimpleNamespace(value="user"), content="Что такое Depends?"
        )
    ]
    client = client_for(service)

    responses = [ask(client), ask(client)]

    assert [r.headers["x-cache"] for r in responses] == ["BYPASS", "BYPASS"]
    assert service.search.search.await_count == 2


def test_with_the_cache_off_the_header_says_bypass(client_for) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=True))

    assert ask(client).headers["x-cache"] == "BYPASS"


def test_a_different_user_asking_the_same_question_is_a_miss(client_for) -> None:  # type: ignore[no-untyped-def]
    service = make_cached_service()
    client = client_for(service)
    ask(client)
    assert ask(client).headers["x-cache"] == "HIT"  # сам владелец ответ получает

    # тот же текст вопроса, те же документы (отпечаток тот же), другой пользователь
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=uuid4())
    other = ask(client)

    assert other.headers["x-cache"] == "MISS"
    assert service.search.search.await_count == 2


def test_an_unknown_dialog_has_no_cache_header(client_for) -> None:  # type: ignore[no-untyped-def]
    client = client_for(make_service(conversation_exists=False))

    response = ask(client)

    assert response.status_code == 404
    assert "x-cache" not in response.headers


def test_a_rate_limited_question_has_no_cache_header(client_for, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(CHAT_PER_MINUTE, "limit", 1)
    client = client_for(make_cached_service())
    ask(client)

    response = ask(client)

    assert response.status_code == 429
    assert "x-cache" not in response.headers


def test_a_hit_still_counts_against_the_rate_limit(client_for, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    # иначе повтор одного вопроса в цикле обходил бы ограничение частоты
    monkeypatch.setattr(CHAT_PER_MINUTE, "limit", 2)
    client = client_for(make_cached_service())

    codes = [ask(client).status_code for _ in range(3)]

    assert codes == [200, 200, 429]


# --- как сервис собирается в настоящем приложении (в тестах выше он подменён)


def build_real_service(cache: InMemoryCache) -> ChatService:
    return get_chat_service(
        AsyncMock(), AsyncMock(), FakeChat(), AsyncMock(), PROFILES, cache
    )


def test_the_real_service_gets_the_answer_cache_over_the_shared_cache(
    monkeypatch,
) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(settings, "answer_cache_ttl_seconds", 120)
    shared = InMemoryCache()

    service = build_real_service(shared)

    assert service.answer_cache is not None
    assert service.answer_cache.cache is shared
    assert service.answer_cache.ttl_seconds == 120


def test_with_a_zero_lifetime_the_real_service_has_no_answer_cache(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(settings, "answer_cache_ttl_seconds", 0)

    assert build_real_service(InMemoryCache()).answer_cache is None
