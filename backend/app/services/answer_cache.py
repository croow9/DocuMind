import hashlib
import logging
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ValidationError, model_validator

from app.core.cache import Cache
from app.core.config import settings
from app.rag.prompt import SYSTEM_PROMPT, WEB_SYSTEM_PROMPT
from app.rag.retrieval import TOP_K
from app.rag.web_profiles import WebProfile
from app.schemas.search import RetrievedChunk

logger = logging.getLogger(__name__)

# Формат записи и схема ключа. Поднимать при любой правке CachedAnswer или _normalized:
# старые записи тогда просто перестанут находиться и истекут сами
FORMAT_VERSION = "v1"

# Как и у кэша страниц: запись больше этого размера не стоит места в Redis
MAX_CACHED_BYTES = 1_000_000


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _normalized(question: str) -> str:
    """Вопрос без различий, которые не меняют смысла: регистр, пробелы, формы символов."""
    return " ".join(unicodedata.normalize("NFKC", question).casefold().split())


class CachedAnswer(BaseModel):
    """Всё, что нужно, чтобы повторить ответ: текст, источники и на какие из них он сослался."""

    answer: str
    sources: list[RetrievedChunk]
    citations: list[int]

    @model_validator(mode="after")
    def _is_consistent(self) -> Self:
        # Запись читается из Redis, а туда мог попасть чужой формат или мусор. Ответ
        # с номером вне источников уронил бы сохранение цитат, поэтому такая запись
        # считается повреждённой
        if not self.answer.strip():
            raise ValueError("пустой ответ")
        if not self.citations:
            raise ValueError("нет сносок")
        if any(not 1 <= number <= len(self.sources) for number in self.citations):
            raise ValueError("сноска ссылается на несуществующий источник")
        return self


@dataclass(frozen=True)
class AnswerLookup:
    """Итог поиска готового ответа до начала потока.

    key — под каким ключом ответ надо будет записать, если его придётся получить
    заново. Он считается один раз, до поиска источников: если документы изменятся,
    пока модель отвечает, запись уйдёт под старым отпечатком и станет
    недостижимой, а не устаревшей. key=None: запрос кэшу не подлежит.
    """

    key: str | None = None
    hit: CachedAnswer | None = None

    @property
    def status(self) -> Literal["HIT", "MISS", "BYPASS"]:
        """Значение заголовка X-Cache."""
        if self.key is None:
            return "BYPASS"
        return "HIT" if self.hit is not None else "MISS"


class AnswerCache:
    """Кэш готовых ответов на первый вопрос диалога (свои документы и интернет).

    Что считается «одним и тем же вопросом» решает ключ, и от него зависит, не
    получит ли пользователь чужой или устаревший ответ:
    - по своим документам в ключе владелец, отпечаток его готовых документов из БД
      (меняется при добавлении, удалении, переиндексации), набор документов, к
      которым сужен вопрос, и вопрос; чужие документы в ответ попасть не могут;
    - по интернету владельца в ключе нет: источники публичные, и общий кэш
      экономит платный поиск. Вместо документов в ключе набор сайтов и то, можем ли
      мы сами скачивать их страницы (от этого зависят источники);
    - в обоих случаях «рецепт»: модели, промпты и число источников. Правка любого
      из них меняет ключ сама, поднимать версию вручную не нужно.
    """

    def __init__(self, cache: Cache, ttl_seconds: int) -> None:
        if ttl_seconds < 1:
            raise ValueError("срок жизни записи должен быть положительным")
        self.cache = cache
        self.ttl_seconds = ttl_seconds
        self._recipe = _digest(
            "\n".join(
                [
                    settings.chat_model,
                    settings.embedding_model,
                    str(settings.chat_max_tokens),
                    str(settings.web_max_pages),
                    str(TOP_K),
                    SYSTEM_PROMPT,
                    WEB_SYSTEM_PROMPT,
                ]
            )
        )[:12]

    def docs_key(
        self,
        owner_id: UUID,
        library: str,
        document_ids: Sequence[UUID] | None,
        question: str,
    ) -> str:
        if document_ids is None:
            scope = "all"
        else:
            # порядок и повторы id на результат не влияют
            scope = _digest("\n".join(sorted({str(i) for i in document_ids})))[:16]
        return (
            f"ans:{FORMAT_VERSION}:docs:{owner_id}:{_digest(library)[:16]}:{scope}"
            f":{self._recipe}:{_digest(_normalized(question))}"
        )

    def web_key(self, profile: WebProfile, question: str) -> str:
        sites = _digest("\n".join(sorted(profile.domains)))[:16]
        fetch = "fetch" if profile.fetch_pages else "snippets"
        return (
            f"ans:{FORMAT_VERSION}:web:{sites}:{fetch}"
            f":{self._recipe}:{_digest(_normalized(question))}"
        )

    async def get(self, key: str) -> CachedAnswer | None:
        raw = await self.cache.get(key)
        if raw is None:
            return None
        try:
            return CachedAnswer.model_validate_json(raw)
        except ValidationError:
            # запись непригодна: ведём себя как при промахе, новый ответ её перезапишет
            logger.warning("Запись кэша ответов повреждена, игнорирую: %s", key)
            return None

    async def remember(
        self,
        key: str,
        answer: str,
        sources: list[RetrievedChunk],
        citations: list[int],
    ) -> None:
        """Записать ответ. Без сносок не пишет: отказ «не нашёл» или ответ, не
        опирающийся на источники, нельзя выдавать за проверенный."""
        if not citations:
            return
        entry = CachedAnswer(answer=answer, sources=sources, citations=citations)
        raw = entry.model_dump_json()
        if len(raw.encode()) > MAX_CACHED_BYTES:
            return
        await self.cache.set(key, raw, self.ttl_seconds)


def build_answer_cache(cache: Cache) -> AnswerCache | None:
    """Кэш ответов из настроек; None, если выключен (срок 0)."""
    if settings.answer_cache_ttl_seconds < 1:
        return None
    return AnswerCache(cache, settings.answer_cache_ttl_seconds)
