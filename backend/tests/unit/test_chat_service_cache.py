from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.sse import ServerSentEvent

from app.core.cache import InMemoryCache
from app.models import UserWebProfileORM
from app.rag.llm import ChatClient, ChatMessage, FakeChat
from app.rag.prompt import NO_ANSWER_TEXT
from app.rag.web_profiles import WebProfile, WebProfiles
from app.schemas.chat import MessageCreate
from app.schemas.search import RetrievedChunk
from app.services.answer_cache import AnswerCache, AnswerLookup, CachedAnswer
from app.services.chat_service import ChatService

OWNER_ID = uuid4()
CONVERSATION_ID = uuid4()
MESSAGE_ID = uuid4()
LIBRARY = "2:2026-01-01T10:00:00+00:00"
QUESTION = "Как объявить зависимость?"

BACKEND = WebProfile(name="backend", title="Backend", domains=("fastapi.tiangolo.com",))
ANALYST = WebProfile(name="analyst", title="Аналитик", domains=("docs.camunda.io",))
PROFILES = WebProfiles([BACKEND, ANALYST], default="backend")


class CountingCache(InMemoryCache):
    """Кэш, который считает записи: на попадании новых быть не должно."""

    def __init__(self) -> None:
        super().__init__()
        self.writes = 0

    async def set(self, key: str, value: str, ttl_seconds: int) -> None:
        self.writes += 1
        await super().set(key, value, ttl_seconds)


def make_chunk(content: str = "текст источника") -> RetrievedChunk:
    return RetrievedChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_title="Руководство",
        heading_path=None,
        content=content,
    )


def make_service(
    chat: ChatClient | None = None,
    sources: list[RetrievedChunk] | None = None,
    cache_enabled: bool = True,
) -> tuple[ChatService, CountingCache, AsyncMock]:
    backend = CountingCache()
    search = AsyncMock()
    search.search.return_value = sources if sources is not None else [make_chunk()]
    service = ChatService(
        AsyncMock(),
        search,
        chat or FakeChat(reply="Ответ [1]."),
        AsyncMock(),
        PROFILES,
        answer_cache=AnswerCache(backend, 3600) if cache_enabled else None,
    )
    service.documents = AsyncMock()
    service.documents.library_fingerprint.return_value = LIBRARY
    save = AsyncMock(return_value=MESSAGE_ID)
    service._save_answer = save  # type: ignore[method-assign]
    return service, backend, save


def docs_payload(**overrides: object) -> MessageCreate:
    return MessageCreate(question=QUESTION, **overrides)  # type: ignore[arg-type]


def web_payload(**overrides: object) -> MessageCreate:
    return MessageCreate(question=QUESTION, web_search=True, **overrides)  # type: ignore[arg-type]


async def lookup(
    service: ChatService,
    payload: MessageCreate,
    history: list[ChatMessage] | None = None,
) -> AnswerLookup:
    return await service.lookup_answer(OWNER_ID, payload, history or [])


async def run(
    service: ChatService, payload: MessageCreate, found: AnswerLookup
) -> list[ServerSentEvent]:
    events = service.answer(OWNER_ID, CONVERSATION_ID, payload, [], found)
    return [event async for event in events]


# --- lookup_answer: что вообще ищем в кэше


async def test_without_a_cache_every_question_goes_to_the_model() -> None:
    service, _, _ = make_service(cache_enabled=False)

    found = await lookup(service, docs_payload())

    assert found == AnswerLookup()
    assert found.status == "BYPASS"
    service.documents.library_fingerprint.assert_not_awaited()


async def test_a_follow_up_in_a_started_dialog_is_not_cached() -> None:
    # «а как с yield?» значит разное в разных диалогах: с историей кэш не трогаем
    service, backend, _ = make_service()
    history = [ChatMessage(role="user", content="Что такое Depends?")]

    found = await lookup(service, docs_payload(), history)

    assert found.status == "BYPASS"
    service.documents.library_fingerprint.assert_not_awaited()
    assert backend.writes == 0


async def test_a_follow_up_is_not_served_from_the_cache_even_if_the_text_matches() -> (
    None
):
    service, _, _ = make_service()
    first = await lookup(service, docs_payload())
    assert first.key is not None
    await service.answer_cache.remember(  # type: ignore[union-attr]
        first.key, "Ответ [1].", [make_chunk()], [1]
    )
    history = [ChatMessage(role="user", content="Что такое Depends?")]

    assert (await lookup(service, docs_payload(), history)).status == "BYPASS"


async def test_without_ready_documents_nothing_is_looked_up() -> None:
    # отвечать будет отказ, а отказы не кэшируются
    service, backend, _ = make_service()
    service.documents.library_fingerprint.return_value = None

    found = await lookup(service, docs_payload())

    assert found.status == "BYPASS"
    assert backend.values == {}


async def test_the_first_question_over_documents_is_a_miss_with_the_key_to_store() -> (
    None
):
    service, _, _ = make_service()
    ids = [uuid4(), uuid4()]

    found = await lookup(service, docs_payload(document_ids=ids))

    assert found.status == "MISS"
    assert found.key == service.answer_cache.docs_key(  # type: ignore[union-attr]
        OWNER_ID, LIBRARY, ids, QUESTION
    )
    service.documents.library_fingerprint.assert_awaited_once_with(OWNER_ID)


async def test_a_stored_answer_is_found_as_a_hit() -> None:
    service, _, _ = make_service()
    miss = await lookup(service, docs_payload())
    assert miss.key is not None
    source = make_chunk()
    await service.answer_cache.remember(miss.key, "Ответ [1].", [source], [1])  # type: ignore[union-attr]

    found = await lookup(service, docs_payload())

    assert found.status == "HIT"
    assert found.hit is not None
    assert found.hit.answer == "Ответ [1]."
    assert found.hit.sources == [source]


async def test_after_the_documents_change_the_old_answer_is_not_found() -> None:
    service, _, _ = make_service()
    old = await lookup(service, docs_payload())
    assert old.key is not None
    await service.answer_cache.remember(old.key, "Старый [1].", [make_chunk()], [1])  # type: ignore[union-attr]

    service.documents.library_fingerprint.return_value = "3:2026-01-02T10:00:00+00:00"
    after = await lookup(service, docs_payload())

    assert after.status == "MISS"
    assert after.key != old.key


async def test_another_owner_does_not_find_the_answer_to_the_same_question() -> None:
    service, _, _ = make_service()
    mine = await lookup(service, docs_payload())
    assert mine.key is not None
    await service.answer_cache.remember(mine.key, "Мой ответ [1].", [make_chunk()], [1])  # type: ignore[union-attr]

    # у чужого пользователя даже при том же отпечатке и том же тексте ключ другой
    theirs = await service.lookup_answer(uuid4(), docs_payload(), [])

    assert theirs.status == "MISS"
    assert theirs.hit is None


async def test_the_web_question_is_keyed_by_the_sites_and_not_by_the_documents() -> (
    None
):
    service, _, _ = make_service()

    found = await lookup(service, web_payload(web_profile="analyst"))

    assert found.key == service.answer_cache.web_key(ANALYST, QUESTION)  # type: ignore[union-attr]
    service.documents.library_fingerprint.assert_not_awaited()


async def test_the_web_answer_is_shared_between_users() -> None:
    service, _, _ = make_service()
    first = await lookup(service, web_payload())
    assert first.key is not None
    await service.answer_cache.remember(first.key, "Ответ [1].", [make_chunk()], [1])  # type: ignore[union-attr]

    other_user = await service.lookup_answer(uuid4(), web_payload(), [])

    assert other_user.status == "HIT"


async def test_a_personal_list_is_keyed_by_its_sites_and_without_page_fetching() -> (
    None
):
    service, _, _ = make_service()
    list_id = uuid4()
    service.user_profiles = AsyncMock()
    service.user_profiles.get_by_id.return_value = UserWebProfileORM(
        id=list_id,
        owner_id=OWNER_ID,
        title="Мой список",
        description="",
        domains=["docs.camunda.io"],
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
    )

    found = await lookup(service, web_payload(my_web_profile_id=list_id))

    service.user_profiles.get_by_id.assert_awaited_once_with(list_id, OWNER_ID)
    cache = service.answer_cache
    assert cache is not None
    personal = WebProfile(
        name="x", title="x", domains=("docs.camunda.io",), fetch_pages=False
    )
    assert found.key == cache.web_key(personal, QUESTION)
    # те же сайты, но со скачиванием страниц (профиль из файла): другие источники
    assert found.key != cache.web_key(ANALYST, QUESTION)


async def test_an_unknown_web_profile_is_a_404_not_a_miss() -> None:
    service, _, _ = make_service()

    with pytest.raises(HTTPException) as exc_info:
        await lookup(service, web_payload(web_profile="нет-такого"))

    assert exc_info.value.status_code == 404


# --- answer: ответ из кэша


def stored_entry(citations: list[int] | None = None) -> CachedAnswer:
    return CachedAnswer(
        answer="Готовый ответ [1].",
        sources=[make_chunk("из кэша")],
        citations=citations or [1],
    )


async def test_a_hit_replays_the_same_events_without_search_or_model() -> None:
    chat = FakeChat()
    service, _, save = make_service(chat=chat)
    entry = stored_entry()

    events = await run(service, docs_payload(), AnswerLookup(key="k", hit=entry))

    assert [e.event for e in events] == ["sources", "token", "done"]
    assert events[0].data[0].number == 1
    assert events[0].data[0].content == "из кэша"
    assert events[1].data.text == "Готовый ответ [1]."
    assert events[2].data.message_id == MESSAGE_ID
    assert events[2].data.citations == [1]
    service.search.search.assert_not_awaited()
    service.web.search.assert_not_awaited()
    assert chat.received == []


async def test_a_hit_is_saved_into_the_dialog_like_a_real_answer() -> None:
    service, _, save = make_service()
    entry = stored_entry()

    await run(service, docs_payload(), AnswerLookup(key="k", hit=entry))

    save.assert_awaited_once_with(
        CONVERSATION_ID, "Готовый ответ [1].", entry.sources, [1]
    )


async def test_a_hit_releases_the_database_connection_before_the_first_event() -> None:
    service, _, _ = make_service()
    events = service.answer(
        OWNER_ID,
        CONVERSATION_ID,
        docs_payload(),
        [],
        AnswerLookup(key="k", hit=stored_entry()),
    )

    first = await anext(events)

    service.session.close.assert_awaited_once()
    assert first.event == "sources"
    await events.aclose()


async def test_a_web_hit_has_no_status_events_and_does_not_search() -> None:
    service, _, _ = make_service()

    events = await run(
        service, web_payload(), AnswerLookup(key="k", hit=stored_entry())
    )

    assert [e.event for e in events] == ["sources", "token", "done"]
    service.web.search.assert_not_awaited()


async def test_a_hit_does_not_rewrite_the_cache() -> None:
    service, backend, _ = make_service()

    await run(service, docs_payload(), AnswerLookup(key="k", hit=stored_entry()))

    assert backend.writes == 0


async def test_a_failure_to_save_a_hit_is_reported_as_an_error_event() -> None:
    service, _, save = make_service()
    save.side_effect = RuntimeError("база недоступна")

    events = await run(
        service, docs_payload(), AnswerLookup(key="k", hit=stored_entry())
    )

    assert [e.event for e in events][-1] == "error"


# --- answer: запись нового ответа


async def test_a_fresh_answer_with_citations_is_remembered_under_the_lookup_key() -> (
    None
):
    source = make_chunk()
    service, backend, _ = make_service(sources=[source])

    await run(service, docs_payload(), AnswerLookup(key="k"))

    entry = await service.answer_cache.get("k")  # type: ignore[union-attr]
    assert entry == CachedAnswer(answer="Ответ [1].", sources=[source], citations=[1])
    assert list(backend.values) == ["k"]


async def test_the_key_is_not_recomputed_while_answering() -> None:
    # документы могли измениться, пока модель отвечала: запись должна уйти под
    # ключом, посчитанным до поиска, а не под новым
    service, _, _ = make_service()

    await run(service, docs_payload(), AnswerLookup(key="k"))

    service.documents.library_fingerprint.assert_not_awaited()


async def test_the_answer_is_remembered_before_done_is_sent() -> None:
    service, backend, _ = make_service()
    events = service.answer(
        OWNER_ID, CONVERSATION_ID, docs_payload(), [], AnswerLookup(key="k")
    )

    seen: list[str] = []
    async for event in events:
        if event.event == "done":
            seen.append("в кэше" if backend.values else "не в кэше")

    # клиент мог уйти сразу после done: к этому моменту запись уже должна быть
    assert seen == ["в кэше"]


async def test_a_refusal_without_sources_is_not_remembered() -> None:
    service, backend, _ = make_service(sources=[])

    events = await run(service, docs_payload(), AnswerLookup(key="k"))

    assert events[1].data.text == NO_ANSWER_TEXT
    assert backend.values == {}


async def test_an_answer_that_cites_nothing_is_not_remembered() -> None:
    service, backend, _ = make_service(chat=FakeChat(reply="Ответ без сносок."))

    await run(service, docs_payload(), AnswerLookup(key="k"))

    assert backend.values == {}


async def test_a_failed_answer_is_not_remembered() -> None:
    class BrokenChat(ChatClient):
        async def stream(self, messages: list[ChatMessage]) -> AsyncGenerator[str]:
            yield "Начало [1] "
            raise RuntimeError("OpenAI недоступен")

    service, backend, _ = make_service(chat=BrokenChat())

    events = await run(service, docs_payload(), AnswerLookup(key="k"))

    assert events[-1].event == "error"
    assert backend.values == {}


async def test_an_answer_the_client_walked_away_from_is_not_remembered() -> None:
    service, backend, _ = make_service()
    events = service.answer(
        OWNER_ID, CONVERSATION_ID, docs_payload(), [], AnswerLookup(key="k")
    )

    await anext(events)  # sources
    await anext(events)  # первый token
    await events.aclose()

    assert backend.values == {}


@pytest.mark.parametrize("found", [None, AnswerLookup()])
async def test_nothing_is_remembered_for_requests_that_bypass_the_cache(
    found: AnswerLookup | None,
) -> None:
    service, backend, _ = make_service()

    events = await run(service, docs_payload(), found)  # type: ignore[arg-type]

    assert events[-1].event == "done"
    assert backend.values == {}


async def test_with_the_cache_off_a_lookup_key_is_ignored() -> None:
    service, backend, _ = make_service(cache_enabled=False)

    events = await run(service, docs_payload(), AnswerLookup(key="k"))

    assert events[-1].event == "done"
    assert backend.values == {}
