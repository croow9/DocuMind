from collections.abc import AsyncIterator
from contextlib import aclosing
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.sse import EventSourceResponse, ServerSentEvent

from app.api.deps import (
    CacheDep,
    ChatClientDep,
    EmbedderDep,
    SessionDep,
    UserDep,
    WebProfilesDep,
    WebSearchDep,
)
from app.api.rate_limit import limit_message_rate
from app.core.metrics import ChatObservation
from app.rag.llm import ChatMessage
from app.schemas.chat import (
    ConversationCreate,
    ConversationDetail,
    ConversationRead,
    ConversationUpdate,
    MessageCreate,
    MessageFeedback,
    TokenData,
)
from app.services.answer_cache import AnswerLookup, build_answer_cache
from app.services.chat_service import ChatService
from app.services.conversation_service import ConversationService
from app.services.search_service import SearchService

router = APIRouter(prefix="/conversations", tags=["Conversations"])


@router.post("", response_model=ConversationRead, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    user: UserDep, db: SessionDep, payload: ConversationCreate | None = None
) -> ConversationRead:
    """Тело можно не передавать: тогда заголовок по умолчанию заменится первым вопросом."""
    service = ConversationService(db)
    conversation = await service.create(user.id, payload or ConversationCreate())
    return ConversationRead.model_validate(conversation)


@router.get("", response_model=list[ConversationRead])
async def list_conversations(
    user: UserDep,
    db: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
    q: Annotated[str, Query(max_length=200)] = "",
) -> list[ConversationRead]:
    service = ConversationService(db)
    conversations = await service.list_conversations(
        user.id, limit=limit, offset=offset, query=q.strip()
    )
    return [ConversationRead.model_validate(c) for c in conversations]


@router.get("/{conversation_id}", response_model=ConversationDetail)
async def get_conversation(
    conversation_id: UUID, user: UserDep, db: SessionDep
) -> ConversationDetail:
    return await ConversationService(db).get_detail(user.id, conversation_id)


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: UUID, user: UserDep, db: SessionDep
) -> None:
    await ConversationService(db).delete(user.id, conversation_id)


@router.patch("/{conversation_id}", response_model=ConversationRead)
async def update_conversation(
    conversation_id: UUID, changes: ConversationUpdate, user: UserDep, db: SessionDep
) -> ConversationRead:
    conversation = await ConversationService(db).update(
        user.id, conversation_id, changes
    )
    return ConversationRead.model_validate(conversation)


@router.put("/{conversation_id}/messages/{message_id}/feedback")
async def set_message_feedback(
    conversation_id: UUID,
    message_id: UUID,
    payload: MessageFeedback,
    user: UserDep,
    db: SessionDep,
) -> MessageFeedback:
    await ConversationService(db).set_feedback(
        user.id, conversation_id, message_id, payload.feedback
    )
    return payload


def get_chat_service(
    db: SessionDep,
    embedder: EmbedderDep,
    chat: ChatClientDep,
    web: WebSearchDep,
    profiles: WebProfilesDep,
    cache: CacheDep,
) -> ChatService:
    return ChatService(
        db,
        SearchService(db, embedder),
        chat,
        web,
        profiles,
        answer_cache=build_answer_cache(cache),
    )


ChatServiceDep = Annotated[ChatService, Depends(get_chat_service)]


async def prepare_message(
    conversation_id: UUID,
    payload: MessageCreate,
    user: UserDep,
    # Ограничитель стоит среди зависимостей, а не в теле: все они выполняются до
    # тела, так что слишком частый вопрос отклоняется раньше, чем сохранится в
    # историю диалога
    _rate_limit: Annotated[None, Depends(limit_message_rate)],
    service: ChatServiceDep,
) -> list[ChatMessage]:
    """Проверки и сохранение вопроса: зависимость выполняется до начала ответа.

    Если вопрос не прошёл проверку, клиент получит обычный 404, а не поток.
    """
    return await service.prepare(user.id, conversation_id, payload)


HistoryDep = Annotated[list[ChatMessage], Depends(prepare_message)]


async def lookup_cached_answer(
    response: Response,
    payload: MessageCreate,
    user: UserDep,
    history: HistoryDep,
    service: ChatServiceDep,
) -> AnswerLookup:
    """Ищет готовый ответ и сообщает исход заголовком X-Cache.

    Это зависимость, а не код внутри потока: заголовки уходят вместе со статусом, а
    он отправляется до первого события. Идёт после prepare_message, поэтому чужой
    диалог или документ уже дал 404, а вопрос сохранён и сосчитан ограничителем.
    """
    lookup = await service.lookup_answer(user.id, payload, history)
    response.headers["X-Cache"] = lookup.status
    return lookup


LookupDep = Annotated[AnswerLookup, Depends(lookup_cached_answer)]


@router.post(
    "/{conversation_id}/messages",
    response_class=EventSourceResponse,
    summary="Задать вопрос: ответ приходит потоком SSE",
)
async def send_message(
    conversation_id: UUID,
    request: Request,
    payload: MessageCreate,
    user: UserDep,
    service: ChatServiceDep,
    history: HistoryDep,
    lookup: LookupDep,
) -> AsyncIterator[ServerSentEvent]:
    """События потока: `sources` (источники), `token` (кусочки ответа),
    затем `done` (id сообщения и номера использованных источников) или `error`.
    С `detailed_progress` приходят id принятого вопроса и уточнённые этапы.

    По умолчанию ищет в документах пользователя. С `web_search: true` ищет в
    официальной документации из интернета: у таких источников вместо id документа
    и чанка приходит `url`. Набор сайтов выбирается полем `web_profile` (список:
    `GET /web-profiles`), без него берётся профиль по умолчанию; неизвестный
    профиль даёт 404. Вместо него можно указать `my_web_profile_id` — личный список
    сайтов пользователя (`/my-web-profiles`); для него тексты берутся только из
    того, что прислал поисковик. `include_documents` включает смешанный поиск,
    область которого можно сузить через `document_ids`. В веб-режиме
    поток начинается событием `status` (`searching`, пока идёт поиск), а перед
    токенами приходит ещё одно (`answering`): поиск занимает секунды, и клиент
    может показывать, на каком этапе вопрос.

    Для последнего вопроса можно передать `retry_message_id` с исходным текстом
    и областью поиска или `edit_message_id`, чтобы добавить исправленный вариант.

    Частота вопросов ограничена на пользователя (пределы в настройках
    `RATE_LIMIT_*`): по своим документам и по интернету считается отдельно, второе
    строже и ещё с дневным потолком. Сверх лимита приходит обычный 429 с заголовком
    `Retry-After` (секунды до конца окна), а не поток; вопрос при этом не сохраняется.

    Ответ на первый вопрос диалога кэшируется (`ANSWER_CACHE_TTL_SECONDS`), если он
    опирается на источники. Заголовок `X-Cache`: `HIT` (ответ взят из кэша: приходят
    те же `sources`, один `token` с целым текстом и `done`, без событий `status`),
    `MISS` (ответ получен заново) или `BYPASS` (вопрос кэшу не подлежит: уточнение
    в уже начатом диалоге, нет готовых документов, кэш выключен). Ответ по своим
    документам виден только владельцу и сбрасывается, когда его документы меняются.
    Из кэша ответ тоже сохраняется в диалог, а лимит частоты считается как обычно.
    """
    mode = (
        "mixed"
        if payload.include_documents
        else "web"
        if payload.web_search
        else "documents"
    )
    observation = ChatObservation(
        mode, lookup.status.lower(), request.state.metrics_started_at
    )
    request.state.chat_observation = observation
    try:
        async with aclosing(
            service.answer(user.id, conversation_id, payload, history, lookup)
        ) as stream:
            async for event in stream:
                if (
                    event.event == "token"
                    and isinstance(event.data, TokenData)
                    and event.data.text.strip()
                ):
                    observation.first_text()
                elif event.event == "done":
                    observation.outcome = "done"
                elif event.event == "error":
                    observation.outcome = "error"
                yield event
            if observation.outcome == "cancelled":
                observation.outcome = "error"
    except Exception:
        observation.outcome = "error"
        raise
