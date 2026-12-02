from uuid import uuid4

import pytest

from app.core.cache import InMemoryCache
from app.core.config import settings
from app.rag.web_profiles import WebProfile
from app.schemas.search import RetrievedChunk
from app.services.answer_cache import (
    FORMAT_VERSION,
    MAX_CACHED_BYTES,
    AnswerCache,
    AnswerLookup,
    CachedAnswer,
    build_answer_cache,
)

OWNER = uuid4()
LIBRARY = "3:2026-01-01T10:00:00+00:00"
QUESTION = "Как объявить зависимость с yield?"


def make_cache(ttl: int = 3600) -> tuple[AnswerCache, InMemoryCache]:
    backend = InMemoryCache()
    return AnswerCache(backend, ttl), backend


def make_chunk(content: str = "текст источника") -> RetrievedChunk:
    return RetrievedChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_title="Руководство",
        heading_path="Зависимости",
        content=content,
    )


def make_profile(
    domains: tuple[str, ...] = ("docs.python.org", "fastapi.tiangolo.com"),
    fetch_pages: bool = True,
    name: str = "backend",
) -> WebProfile:
    return WebProfile(
        name=name, title="Профиль", domains=domains, fetch_pages=fetch_pages
    )


# --- ключ по своим документам: кому и что можно отдать


def test_the_same_question_of_the_same_owner_gets_the_same_key() -> None:
    cache, _ = make_cache()

    assert cache.docs_key(OWNER, LIBRARY, None, QUESTION) == cache.docs_key(
        OWNER, LIBRARY, None, QUESTION
    )


def test_another_owner_never_shares_a_key_for_the_same_question() -> None:
    # главное свойство кэша: ответ по моим документам не должен достаться другому
    cache, _ = make_cache()

    mine = cache.docs_key(uuid4(), LIBRARY, None, QUESTION)
    theirs = cache.docs_key(uuid4(), LIBRARY, None, QUESTION)

    assert mine != theirs


def test_the_owner_is_readable_in_the_key_so_all_their_answers_can_be_found() -> None:
    cache, _ = make_cache()

    assert f":docs:{OWNER}:" in cache.docs_key(OWNER, LIBRARY, None, QUESTION)


def test_a_changed_library_gives_a_different_key() -> None:
    cache, _ = make_cache()

    before = cache.docs_key(OWNER, "3:2026-01-01T10:00:00+00:00", None, QUESTION)
    added = cache.docs_key(OWNER, "4:2026-01-02T10:00:00+00:00", None, QUESTION)
    replaced = cache.docs_key(OWNER, "3:2026-01-02T10:00:00+00:00", None, QUESTION)

    assert len({before, added, replaced}) == 3


def test_the_question_is_not_stored_in_clear_in_the_key() -> None:
    cache, _ = make_cache()

    key = cache.docs_key(OWNER, LIBRARY, None, "пароль от базы: секрет")

    assert "секрет" not in key
    assert "пароль" not in key


@pytest.mark.parametrize(
    "variant",
    [
        "как объявить зависимость с yield?",
        "  Как   объявить зависимость\tс yield?\n",
        "КАК ОБЪЯВИТЬ ЗАВИСИМОСТЬ С YIELD?",
        "Как объявить зависимость с ｙｉｅｌｄ?",  # символы полной ширины
    ],
)
def test_differences_that_do_not_change_the_meaning_share_a_key(variant: str) -> None:
    cache, _ = make_cache()

    assert cache.docs_key(OWNER, LIBRARY, None, variant) == cache.docs_key(
        OWNER, LIBRARY, None, QUESTION
    )


def test_a_different_question_gets_a_different_key() -> None:
    cache, _ = make_cache()

    assert cache.docs_key(OWNER, LIBRARY, None, QUESTION) != cache.docs_key(
        OWNER, LIBRARY, None, "Как объявить зависимость?"
    )


def test_all_documents_and_a_selection_are_different_questions() -> None:
    cache, _ = make_cache()
    first = uuid4()

    assert cache.docs_key(OWNER, LIBRARY, None, QUESTION) != cache.docs_key(
        OWNER, LIBRARY, [first], QUESTION
    )


def test_order_and_repeats_of_document_ids_do_not_matter() -> None:
    cache, _ = make_cache()
    first, second = uuid4(), uuid4()

    assert (
        cache.docs_key(OWNER, LIBRARY, [first, second], QUESTION)
        == cache.docs_key(OWNER, LIBRARY, [second, first], QUESTION)
        == cache.docs_key(OWNER, LIBRARY, [second, first, second], QUESTION)
    )


def test_different_documents_get_different_keys() -> None:
    cache, _ = make_cache()
    first, second = uuid4(), uuid4()

    assert cache.docs_key(OWNER, LIBRARY, [first], QUESTION) != cache.docs_key(
        OWNER, LIBRARY, [second], QUESTION
    )
    assert cache.docs_key(OWNER, LIBRARY, [first], QUESTION) != cache.docs_key(
        OWNER, LIBRARY, [first, second], QUESTION
    )


def test_the_key_carries_the_format_version() -> None:
    cache, _ = make_cache()

    assert FORMAT_VERSION == "v1"
    assert cache.docs_key(OWNER, LIBRARY, None, QUESTION).startswith("ans:v1:docs:")
    assert cache.web_key(make_profile(), QUESTION).startswith("ans:v1:web:")


# --- рецепт: правка моделей или промптов сама меняет ключ


def key_after(monkeypatch: pytest.MonkeyPatch, target: str, value: object) -> str:
    monkeypatch.setattr(target, value)
    cache, _ = make_cache()
    return cache.docs_key(OWNER, LIBRARY, None, QUESTION)


@pytest.mark.parametrize(
    ("target", "value"),
    [
        ("app.services.answer_cache.settings.chat_model", "gpt-5-mini"),
        (
            "app.services.answer_cache.settings.embedding_model",
            "text-embedding-3-large",
        ),
        ("app.services.answer_cache.settings.chat_max_tokens", 2000),
        ("app.services.answer_cache.settings.web_max_pages", 9),
        ("app.services.answer_cache.TOP_K", 12),
        ("app.services.answer_cache.SYSTEM_PROMPT", "другая инструкция"),
        ("app.services.answer_cache.WEB_SYSTEM_PROMPT", "другая веб-инструкция"),
    ],
)
def test_changing_anything_the_answer_depends_on_changes_the_key(
    monkeypatch: pytest.MonkeyPatch, target: str, value: object
) -> None:
    before = make_cache()[0].docs_key(OWNER, LIBRARY, None, QUESTION)

    assert key_after(monkeypatch, target, value) != before


def test_the_recipe_also_changes_web_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    before = make_cache()[0].web_key(make_profile(), QUESTION)
    monkeypatch.setattr(settings, "chat_model", "gpt-5-mini")

    assert make_cache()[0].web_key(make_profile(), QUESTION) != before


# --- ключ по интернету: общий для всех, но с учётом набора сайтов


def test_web_answers_are_shared_between_users_on_purpose() -> None:
    # владельца в веб-ключе нет вовсе: источники публичные, общий кэш экономит поиск
    cache, _ = make_cache()
    key = cache.web_key(make_profile(), QUESTION)

    assert str(OWNER) not in key
    assert key == cache.web_key(make_profile(), QUESTION)


def test_a_different_set_of_sites_is_a_different_web_key() -> None:
    cache, _ = make_cache()

    assert cache.web_key(make_profile(), QUESTION) != cache.web_key(
        make_profile(domains=("docs.python.org",)), QUESTION
    )


def test_order_of_sites_and_the_profile_name_do_not_matter() -> None:
    # личный список и профиль из файла с одинаковыми сайтами дают одни источники
    cache, _ = make_cache()

    assert cache.web_key(make_profile(), QUESTION) == cache.web_key(
        make_profile(domains=("fastapi.tiangolo.com", "docs.python.org"), name="mine"),
        QUESTION,
    )


def test_whether_we_may_fetch_pages_changes_the_web_key() -> None:
    # без скачивания у личного списка только отрывки от поисковика: другие источники
    cache, _ = make_cache()

    assert cache.web_key(make_profile(fetch_pages=True), QUESTION) != cache.web_key(
        make_profile(fetch_pages=False), QUESTION
    )


def test_web_and_own_documents_never_share_keys() -> None:
    cache, _ = make_cache()

    assert cache.web_key(make_profile(), QUESTION) != cache.docs_key(
        OWNER, LIBRARY, None, QUESTION
    )


def test_web_question_is_normalized_like_the_others() -> None:
    cache, _ = make_cache()

    assert cache.web_key(make_profile(), "  КАК объявить зависимость с yield? ") == (
        cache.web_key(make_profile(), QUESTION)
    )


# --- запись и чтение


async def test_a_remembered_answer_comes_back_unchanged() -> None:
    cache, _ = make_cache()
    sources = [make_chunk("один"), make_chunk("два")]
    key = cache.docs_key(OWNER, LIBRARY, None, QUESTION)

    await cache.remember(key, "Ответ [2].", sources, [2])
    entry = await cache.get(key)

    assert entry == CachedAnswer(answer="Ответ [2].", sources=sources, citations=[2])


async def test_a_web_source_survives_the_round_trip_with_its_url() -> None:
    cache, _ = make_cache()
    page = RetrievedChunk(
        chunk_id=None,
        document_id=None,
        document_title="FastAPI",
        heading_path=None,
        content="текст",
        url="https://fastapi.tiangolo.com/tutorial/",
    )

    await cache.remember("k", "Ответ [1].", [page], [1])

    entry = await cache.get("k")
    assert entry is not None
    assert entry.sources[0].url == "https://fastapi.tiangolo.com/tutorial/"
    assert entry.sources[0].chunk_id is None


async def test_the_entry_lives_for_the_configured_time() -> None:
    cache, backend = make_cache(ttl=777)

    await cache.remember("k", "Ответ [1].", [make_chunk()], [1])

    assert backend.ttls["k"] == 777


async def test_an_answer_without_citations_is_not_remembered() -> None:
    # отказ «не нашёл» или ответ не по источникам нельзя выдавать за проверенный
    cache, backend = make_cache()

    await cache.remember("k", "Не нашлось.", [make_chunk()], [])

    assert backend.values == {}


async def test_an_oversized_answer_is_not_remembered() -> None:
    cache, backend = make_cache()
    huge = make_chunk("я" * MAX_CACHED_BYTES)

    await cache.remember("k", "Ответ [1].", [huge], [1])

    assert backend.values == {}


async def test_a_missing_entry_is_a_miss() -> None:
    cache, _ = make_cache()

    assert await cache.get("нет такого") is None


@pytest.mark.parametrize(
    "raw",
    [
        "не json",
        '{"answer": "x"}',
        '{"answer": "  ", "sources": [], "citations": [1]}',
        '{"answer": "Ответ", "sources": [], "citations": []}',
        # сноска на источник, которого нет: сохранение цитат упало бы с IndexError
        '{"answer": "Ответ", "sources": [], "citations": [1]}',
        '{"answer": "Ответ", "sources": [], "citations": [0]}',
    ],
)
async def test_a_damaged_entry_is_treated_as_a_miss_not_an_error(raw: str) -> None:
    cache, backend = make_cache()
    backend.values["k"] = raw

    assert await cache.get("k") is None


async def test_an_entry_whose_only_flaw_is_a_blank_answer_is_damaged() -> None:
    # источники и сноски в порядке: единственное, что не так, это пустой текст
    cache, backend = make_cache()
    good = CachedAnswer(answer="Ответ [1].", sources=[make_chunk()], citations=[1])
    backend.values["k"] = good.model_dump_json().replace("Ответ [1].", "   ")

    assert await cache.get("k") is None


async def test_a_new_answer_replaces_a_damaged_entry() -> None:
    cache, backend = make_cache()
    backend.values["k"] = "мусор"

    await cache.remember("k", "Ответ [1].", [make_chunk()], [1])

    assert (await cache.get("k")) is not None


# --- настройки и вид ответа


def test_a_non_positive_lifetime_is_refused_instead_of_storing_forever_or_never() -> (
    None
):
    with pytest.raises(ValueError):
        AnswerCache(InMemoryCache(), 0)


def test_the_cache_is_built_from_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "answer_cache_ttl_seconds", 120)

    built = build_answer_cache(InMemoryCache())

    assert built is not None
    assert built.ttl_seconds == 120


def test_a_zero_lifetime_turns_the_cache_off(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "answer_cache_ttl_seconds", 0)

    assert build_answer_cache(InMemoryCache()) is None


def test_lookup_status_says_what_happened() -> None:
    entry = CachedAnswer(answer="О [1].", sources=[make_chunk()], citations=[1])

    assert AnswerLookup().status == "BYPASS"
    assert AnswerLookup(key="k").status == "MISS"
    assert AnswerLookup(key="k", hit=entry).status == "HIT"
