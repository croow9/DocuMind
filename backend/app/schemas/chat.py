from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models.message import FeedbackValue, MessageRole

# Каждый вопрос стоит денег (эмбеддинг + запрос к LLM), поэтому длина ограничена
MAX_QUESTION_LENGTH = 2000
MAX_DOCUMENT_IDS = 20

# Пока заголовок не задан, у диалога он такой; по первому вопросу его заменят
DEFAULT_CONVERSATION_TITLE = "Новый диалог"
MAX_TITLE_LENGTH = 255


class MessageScope(BaseModel):
    """Источники для одного вопроса, в том числе для последующего повтора."""

    # лишние поля отклоняем, а пробелы по краям срезаем до проверки длины
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    # None (поле не передано) значит «искать по всем документам»; пустой список
    # запрещён, чтобы «ничего не выбрано» не путалось с «выбрано всё»
    document_ids: list[UUID] | None = Field(
        default=None, min_length=1, max_length=MAX_DOCUMENT_IDS
    )
    # True: искать не в своих документах, а в официальной документации из
    # интернета. Платная операция, поэтому включается только явно
    web_search: bool = False
    include_documents: bool = False
    # Набор сайтов для поиска в интернете (список: GET /web-profiles); без него
    # берётся профиль по умолчанию
    web_profile: str | None = Field(default=None, min_length=1, max_length=64)
    # Вместо готового набора сайтов — личный список пользователя
    # (POST /my-web-profiles); чужой или удалённый список даёт 404
    my_web_profile_id: UUID | None = None

    @model_validator(mode="after")
    def _web_search_excludes_document_ids(self) -> Self:
        if self.include_documents and not self.web_search:
            raise ValueError("include_documents требует web_search")
        if (
            self.web_search
            and not self.include_documents
            and self.document_ids is not None
        ):
            raise ValueError("web_search нельзя сочетать с document_ids")
        return self

    @model_validator(mode="after")
    def _web_profile_needs_web_search(self) -> Self:
        if self.web_profile is not None and not self.web_search:
            raise ValueError("web_profile имеет смысл только вместе с web_search")
        return self

    @model_validator(mode="after")
    def _my_web_profile_rules(self) -> Self:
        if self.my_web_profile_id is None:
            return self
        if not self.web_search:
            raise ValueError("my_web_profile_id имеет смысл только вместе с web_search")
        if self.web_profile is not None:
            raise ValueError("web_profile и my_web_profile_id указывать вместе нельзя")
        return self


class MessageCreate(MessageScope):
    question: str = Field(min_length=1, max_length=MAX_QUESTION_LENGTH)
    retry_message_id: UUID | None = None
    edit_message_id: UUID | None = None
    detailed_progress: bool = False

    @model_validator(mode="after")
    def _one_turn_action(self) -> Self:
        if self.retry_message_id and self.edit_message_id:
            raise ValueError("Выберите повтор или редактирование вопроса")
        return self

    def search_scope(self) -> dict[str, object]:
        return self.model_dump(mode="json", include=set(MessageScope.model_fields))


# --- данные событий потока (SSE)


class SourceRead(BaseModel):
    """Источник, который увидела модель: номер в промпте и откуда он взят."""

    number: int
    chunk_id: UUID | None
    document_id: UUID | None
    document_title: str
    heading_path: str | None
    content: str
    url: str | None = None
    page_number: int | None = None


class StatusData(BaseModel):
    """Где сейчас обработка вопроса: веб-режим молчит до первого токена секунд десять."""

    stage: Literal["searching", "documents", "sources_found", "answering", "warning"]
    text: str


class AcceptedData(BaseModel):
    message_id: UUID


class TokenData(BaseModel):
    text: str


class DoneData(BaseModel):
    message_id: UUID
    # номера источников, на которые ответ действительно сослался
    citations: list[int]


class ErrorData(BaseModel):
    model_config = ConfigDict(frozen=True)

    detail: str


# --- профили сайтов для поиска в интернете


class WebProfileRead(BaseModel):
    name: str
    title: str
    description: str
    # сами домены не отдаём: клиенту нужно выбрать направление, а не читать список
    domains_count: int
    is_default: bool


# --- диалоги и их история


class ConversationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(
        default=DEFAULT_CONVERSATION_TITLE, min_length=1, max_length=MAX_TITLE_LENGTH
    )


class ConversationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    created_at: datetime
    pinned: bool = False


class ConversationUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=1, max_length=MAX_TITLE_LENGTH)
    pinned: bool | None = None

    @model_validator(mode="after")
    def _changes_required(self) -> Self:
        if self.title is None and self.pinned is None:
            raise ValueError("Укажите название или состояние закрепления")
        return self


class CitationRead(BaseModel):
    """Цитата: копия источника на момент ответа и (если жив) ссылка на него."""

    model_config = ConfigDict(from_attributes=True)

    number: int
    document_title: str
    heading_path: str | None
    content: str
    document_id: UUID | None
    chunk_id: UUID | None
    url: str | None
    page_number: int | None = None


class MessageRead(BaseModel):
    id: UUID
    role: MessageRole
    content: str
    created_at: datetime
    citations: list[CitationRead]
    search_scope: MessageScope | None = None
    reply_to: UUID | None = None
    feedback: FeedbackValue | None = None


class MessageFeedback(BaseModel):
    model_config = ConfigDict(extra="forbid")

    feedback: FeedbackValue | None


class ConversationDetail(ConversationRead):
    messages: list[MessageRead]
