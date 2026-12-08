import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import aclosing
from uuid import UUID

from fastapi import HTTPException, status
from fastapi.sse import ServerSentEvent
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.metrics import CHAT_STAGE
from app.db.session import AsyncSessionLocal
from app.models import CitationORM
from app.models.message import MessageRole
from app.rag.llm import ChatClient, ChatMessage
from app.rag.prompt import (
    MAX_HISTORY_MESSAGES,
    NO_ANSWER_TEXT,
    NO_FILTERED_ANSWER_TEXT,
    NO_MIXED_ANSWER_TEXT,
    NO_WEB_ANSWER_TEXT,
    build_messages,
    extract_citation_numbers,
)
from app.rag.web_profiles import WebProfile, WebProfiles
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.document_repo import DocumentRepository
from app.repositories.message_repo import MessageRepository
from app.repositories.user_web_profile_repo import UserWebProfileRepository
from app.schemas.chat import (
    DEFAULT_CONVERSATION_TITLE,
    AcceptedData,
    DoneData,
    ErrorData,
    MessageCreate,
    SourceRead,
    StatusData,
    TokenData,
)
from app.schemas.search import RetrievedChunk
from app.services.answer_cache import AnswerCache, AnswerLookup
from app.services.search_service import SearchService
from app.services.user_web_profile_service import (
    NOT_FOUND_TEXT as PERSONAL_PROFILE_NOT_FOUND_TEXT,
)
from app.services.user_web_profile_service import web_profile_from_row
from app.services.web_search_service import WebSearchService

logger = logging.getLogger(__name__)

STREAM_ERROR_TEXT = "Не удалось получить ответ. Попробуйте задать вопрос ещё раз."

SEARCHING_TEXT = "Ищу в документации…"
ANSWERING_TEXT = "Читаю найденное и формулирую ответ…"
WEB_SEARCH_TIMEOUT_SECONDS = 30
MIXED_SOURCE_LIMIT_PER_ORIGIN = 3
WEB_SEARCH_TIMEOUT_TEXT = (
    "Веб-поиск не успел завершиться. Попробуйте отправить вопрос ещё раз."
)

# Сколько прежних вопросов диалога отдаём поиску по интернету как контекст
MAX_WEB_CONTEXT_QUESTIONS = 2

# Длина заголовка диалога, названного по первому вопросу
AUTO_TITLE_LENGTH = 60


def title_from_question(question: str) -> str:
    """Заголовок диалога из вопроса: в одну строку и не длиннее AUTO_TITLE_LENGTH."""
    text = " ".join(question.split())
    if len(text) <= AUTO_TITLE_LENGTH:
        return text
    return text[: AUTO_TITLE_LENGTH - 1].rstrip() + "…"


def _sources_event(sources: list[RetrievedChunk]) -> ServerSentEvent:
    return ServerSentEvent(
        event="sources",
        data=[
            SourceRead(number=number, **chunk.model_dump())
            for number, chunk in enumerate(sources, start=1)
        ],
    )


class ChatService:
    def __init__(
        self,
        session: AsyncSession,
        search: SearchService,
        chat: ChatClient,
        web: WebSearchService,
        profiles: WebProfiles,
        session_factory: async_sessionmaker[AsyncSession] = AsyncSessionLocal,
        answer_cache: AnswerCache | None = None,
    ) -> None:
        self.session = session
        self.conversations = ConversationRepository(session)
        self.messages = MessageRepository(session)
        self.documents = DocumentRepository(session)
        self.user_profiles = UserWebProfileRepository(session)
        self.search = search
        self.chat = chat
        self.web = web
        self.profiles = profiles
        # ответ сохраняется в собственной короткой сессии (см. _save_answer)
        self.session_factory = session_factory
        # None: кэш ответов выключен, каждый вопрос идёт к модели
        self.answer_cache = answer_cache
        self.question_id: UUID | None = None

    async def prepare(
        self, owner_id: UUID, conversation_id: UUID, payload: MessageCreate
    ) -> list[ChatMessage]:
        """Всё, что может закончиться обычной HTTP-ошибкой, до начала потока.

        Внутри потока HTTPException не сработает: статус 200 уже отправлен.
        Поэтому проверки и сохранение вопроса идут здесь, а поток начинается,
        только если всё в порядке. Возвращает недавнюю переписку для промпта.
        """
        conversation = await self.conversations.get_by_id(conversation_id, owner_id)
        if conversation is None:
            # чужой диалог неотличим от несуществующего: не раскрываем его наличие
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Диалог не найден"
            )

        if payload.web_search:
            # неизвестный профиль — такая же ошибка клиента, как чужой документ
            await self._resolve_web_profile(owner_id, payload)

        if payload.document_ids is not None:
            owned = await self.documents.get_owned_ids(payload.document_ids, owner_id)
            if owned != set(payload.document_ids):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Документ не найден",
                )

        target_id = payload.retry_message_id or payload.edit_message_id
        parent = None
        if target_id:
            parent = await self.messages.latest_question(conversation.id)
            if parent is None or parent.id != target_id:
                raise HTTPException(
                    status.HTTP_409_CONFLICT, "Действие доступно для последнего вопроса"
                )
            if payload.retry_message_id and (
                parent.content != payload.question
                or (
                    parent.search_scope is not None
                    and parent.search_scope != payload.search_scope()
                )
            ):
                raise HTTPException(
                    status.HTTP_409_CONFLICT,
                    "Повторите исходный вопрос с прежними источниками",
                )
            history = await self.messages.history_before(parent, MAX_HISTORY_MESSAGES)
        else:
            history = await self.messages.last_messages(
                conversation.id, MAX_HISTORY_MESSAGES
            )

        if payload.retry_message_id and parent is not None:
            self.question_id = parent.id
        else:
            question = await self.messages.create(
                conversation.id, MessageRole.USER, payload.question
            )
            question.search_scope = payload.search_scope()
            question.reply_to = payload.edit_message_id
            self.question_id = question.id
        if not history and conversation.title == DEFAULT_CONVERSATION_TITLE:
            # первый вопрос диалога без своего заголовка: называем диалог по нему,
            # иначе в списке диалогов все они выглядели бы одинаково
            conversation.title = title_from_question(payload.question)
        # вопрос сохраняется сразу: он не пропадёт, даже если ответ не получится
        await self.session.commit()
        return [
            ChatMessage(role=message.role.value, content=message.content)
            for message in history
        ]

    async def lookup_answer(
        self, owner_id: UUID, payload: MessageCreate, history: list[ChatMessage]
    ) -> AnswerLookup:
        """Есть ли готовый ответ на этот вопрос. Вызывается до потока: пока сессия БД жива.

        Кэшу подлежит только первый вопрос диалога. Уточнение («а как с yield?»)
        значит разное в зависимости от переписки, и ответ на тот же текст в другом
        диалоге был бы чужим. Первым вопросом считается тот, у которого нет истории.
        """
        cache = self.answer_cache
        if (
            cache is None
            or history
            or payload.include_documents
            or payload.retry_message_id
            or payload.edit_message_id
        ):
            return AnswerLookup()
        if payload.web_search:
            profile = await self._resolve_web_profile(owner_id, payload)
            key = cache.web_key(profile, payload.question)
        else:
            library = await self.documents.library_fingerprint(owner_id)
            if library is None:
                # готовых документов нет: ответом будет отказ, а его не кэшируем
                return AnswerLookup()
            key = cache.docs_key(
                owner_id, library, payload.document_ids, payload.question
            )
        return AnswerLookup(key=key, hit=await cache.get(key))

    async def _resolve_web_profile(
        self, owner_id: UUID, payload: MessageCreate
    ) -> WebProfile:
        """Набор сайтов для вопроса: личный список владельца или профиль из файла."""
        if payload.my_web_profile_id is not None:
            row = await self.user_profiles.get_by_id(
                payload.my_web_profile_id, owner_id
            )
            if row is None:
                # чужой список неотличим от несуществующего
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=PERSONAL_PROFILE_NOT_FOUND_TEXT,
                )
            return web_profile_from_row(row)
        profile = self.profiles.get(payload.web_profile)
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Профиль не найден"
            )
        return profile

    async def answer(
        self,
        owner_id: UUID,
        conversation_id: UUID,
        payload: MessageCreate,
        history: list[ChatMessage],
        lookup: AnswerLookup | None = None,
    ) -> AsyncGenerator[ServerSentEvent, None]:
        """Поток событий: sources -> token... -> done (или error).

        В режиме поиска по интернету вокруг них идут события status: «searching»
        до поиска (он занимает секунды) и «answering» перед ответом модели.

        Если в lookup нашёлся готовый ответ, поиск и модель не нужны: приходят те
        же sources, один token с целым ответом и done (событий status нет). Ответ
        всё равно сохраняется в диалог пользователя, как настоящий.

        Любой сбой внутри превращается в событие error: исключение из потока
        клиент не увидит, соединение просто оборвётся. Отмена (клиент ушёл)
        исключением Exception не является и проходит насквозь: в этом случае
        неполный ответ не сохраняется.
        """
        try:
            if payload.detailed_progress and self.question_id:
                yield ServerSentEvent(
                    event="accepted", data=AcceptedData(message_id=self.question_id)
                )
            if lookup is not None and lookup.hit is not None:
                cached = lookup.hit
                await self.session.close()
                yield _sources_event(cached.sources)
                yield ServerSentEvent(event="token", data=TokenData(text=cached.answer))
                message_id = await self._save_answer(
                    conversation_id, cached.answer, cached.sources, cached.citations
                )
                yield ServerSentEvent(
                    event="done",
                    data=DoneData(message_id=message_id, citations=cached.citations),
                )
                return

            sources: list[RetrievedChunk] = []
            if not payload.web_search or payload.include_documents:
                if payload.detailed_progress:
                    yield ServerSentEvent(
                        event="status",
                        data=StatusData(
                            stage="documents", text="Ищу в ваших документах…"
                        ),
                    )
                with CHAT_STAGE.labels("document_search").time():
                    if payload.include_documents:
                        sources = await self.search.search(
                            owner_id,
                            payload.question,
                            payload.document_ids,
                            top_k=MIXED_SOURCE_LIMIT_PER_ORIGIN,
                        )
                    else:
                        sources = await self.search.search(
                            owner_id, payload.question, payload.document_ids
                        )

            if payload.web_search:
                yield ServerSentEvent(
                    event="status",
                    data=StatusData(stage="searching", text=SEARCHING_TEXT),
                )
                # поиску нужны прежние вопросы, чтобы понять короткое уточнение
                previous = [m.content for m in history if m.role == "user"]
                profile = await self._resolve_web_profile(owner_id, payload)
                await self.session.close()
                try:
                    with CHAT_STAGE.labels("web_search").time():
                        async with asyncio.timeout(WEB_SEARCH_TIMEOUT_SECONDS):
                            web_sources = await self.web.search(
                                payload.question,
                                profile,
                                context=previous[-MAX_WEB_CONTEXT_QUESTIONS:],
                            )
                    sources.extend(
                        web_sources[:MIXED_SOURCE_LIMIT_PER_ORIGIN]
                        if payload.include_documents
                        else web_sources
                    )
                except TimeoutError:
                    logger.warning(
                        "Истекло время веб-поиска, диалог %s", conversation_id
                    )
                    if not sources:
                        yield ServerSentEvent(
                            event="error",
                            data=ErrorData(detail=WEB_SEARCH_TIMEOUT_TEXT),
                        )
                        return
                    yield ServerSentEvent(
                        event="status",
                        data=StatusData(
                            stage="warning",
                            text="Веб-поиск не успел завершиться. Использую ваши документы.",
                        ),
                    )
            else:
                # Сохраняем ответ в отдельной сессии, поэтому возвращаем
                # соединение в пул перед ожиданием модели.
                await self.session.close()

            if payload.detailed_progress:
                yield ServerSentEvent(
                    event="status",
                    data=StatusData(
                        stage="sources_found",
                        text=f"Источников найдено: {len(sources)}",
                    ),
                )
            yield _sources_event(sources)

            parts: list[str] = []
            if sources:
                if payload.web_search or payload.detailed_progress:
                    yield ServerSentEvent(
                        event="status",
                        data=StatusData(stage="answering", text=ANSWERING_TEXT),
                    )
                messages = build_messages(
                    payload.question,
                    sources,
                    history,
                    web=payload.web_search,
                    mixed=payload.include_documents,
                    filtered=payload.document_ids is not None,
                )
                # aclosing: если читатель ушёл, поток LLM закрывается сразу,
                # а не когда до него доберётся сборщик мусора
                with CHAT_STAGE.labels("generation").time():
                    async with aclosing(self.chat.stream(messages)) as stream:
                        async for piece in stream:
                            parts.append(piece)
                            yield ServerSentEvent(
                                event="token", data=TokenData(text=piece)
                            )
            else:
                # искать нечего: LLM не зовём, это дешевле и без выдумок
                no_answer = (
                    NO_MIXED_ANSWER_TEXT
                    if payload.include_documents
                    else NO_WEB_ANSWER_TEXT
                    if payload.web_search
                    else NO_FILTERED_ANSWER_TEXT
                    if payload.document_ids is not None
                    else NO_ANSWER_TEXT
                )
                parts.append(no_answer)
                yield ServerSentEvent(event="token", data=TokenData(text=no_answer))

            answer = "".join(parts)
            if not answer.strip():
                raise ValueError("Модель вернула пустой ответ")

            numbers = extract_citation_numbers(answer, len(sources))
            message_id = await self._save_answer(
                conversation_id, answer, sources, numbers
            )
            if self.answer_cache is not None and lookup is not None and lookup.key:
                # до done: клиент мог уйти сразу после него, и запись бы не состоялась
                await self.answer_cache.remember(lookup.key, answer, sources, numbers)
            yield ServerSentEvent(
                event="done", data=DoneData(message_id=message_id, citations=numbers)
            )
        except Exception:
            logger.exception(
                "Не удалось ответить на вопрос, диалог %s", conversation_id
            )
            yield ServerSentEvent(
                event="error", data=ErrorData(detail=STREAM_ERROR_TEXT)
            )

    async def _save_answer(
        self,
        conversation_id: UUID,
        answer: str,
        sources: list[RetrievedChunk],
        numbers: list[int],
    ) -> UUID:
        try:
            return await self._store_answer(
                conversation_id, answer, sources, numbers, keep_links=True
            )
        except IntegrityError:
            # Пока модель отвечала, документ могли удалить или переиндексировать:
            # его чанки исчезли, и ссылка на них нарушает внешний ключ. Ответ
            # важнее ссылок, а копия источника в цитате всё равно сохранится
            logger.warning(
                "Источник пропал во время ответа, сохраняю цитаты без ссылок"
            )
            return await self._store_answer(
                conversation_id, answer, sources, numbers, keep_links=False
            )

    async def _store_answer(
        self,
        conversation_id: UUID,
        answer: str,
        sources: list[RetrievedChunk],
        numbers: list[int],
        keep_links: bool,
    ) -> UUID:
        # собственная сессия: сессия запроса к этому моменту уже закрыта
        async with self.session_factory() as session:
            repo = MessageRepository(session)
            message = await repo.create(conversation_id, MessageRole.ASSISTANT, answer)
            message.reply_to = self.question_id
            await repo.add_citations(
                [
                    CitationORM(
                        message_id=message.id,
                        number=number,
                        # копия источника: переиндексация не сломает историю
                        document_title=sources[number - 1].document_title,
                        heading_path=sources[number - 1].heading_path,
                        page_number=sources[number - 1].page_number,
                        content=sources[number - 1].content,
                        document_id=sources[number - 1].document_id
                        if keep_links
                        else None,
                        chunk_id=sources[number - 1].chunk_id if keep_links else None,
                        # адрес страницы не ссылка на строку БД: внешнего ключа нет,
                        # и он остаётся даже в запасном сохранении без ссылок
                        url=sources[number - 1].url,
                    )
                    for number in numbers
                ]
            )
            await session.commit()
            return message.id
