from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import func, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CitationORM, ConversationORM, MessageORM
from app.models.message import FeedbackValue, MessageRole
from app.repositories.site_usage_repo import SiteUsageRepository


class MessageRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(
        self, conversation_id: UUID, role: MessageRole, content: str
    ) -> MessageORM:
        message = MessageORM(
            conversation_id=conversation_id, role=role, content=content
        )
        self.session.add(message)
        # flush выдаёт сообщению id, он нужен для цитат
        await self.session.flush()
        if role is MessageRole.USER:
            await SiteUsageRepository(self.session).increment_questions()
        return message

    async def add_citations(self, citations: Sequence[CitationORM]) -> None:
        self.session.add_all(citations)
        await self.session.flush()

    async def set_feedback(
        self,
        owner_id: UUID,
        conversation_id: UUID,
        message_id: UUID,
        feedback: FeedbackValue | None,
    ) -> bool:
        owned_conversation = select(ConversationORM.id).where(
            ConversationORM.id == conversation_id, ConversationORM.owner_id == owner_id
        )
        result = await self.session.execute(
            update(MessageORM)
            .where(
                MessageORM.id == message_id,
                MessageORM.conversation_id.in_(owned_conversation),
                MessageORM.role == MessageRole.ASSISTANT,
            )
            .values(feedback=feedback)
            .returning(MessageORM.id)
        )
        return result.scalar_one_or_none() is not None

    async def activity_counts(self, owner_id: UUID) -> tuple[int, int, int]:
        result = await self.session.execute(
            select(
                func.count().filter(MessageORM.role == MessageRole.USER),
                func.count().filter(MessageORM.feedback == "up"),
                func.count().filter(MessageORM.feedback == "down"),
            )
            .select_from(MessageORM)
            .join(ConversationORM, MessageORM.conversation_id == ConversationORM.id)
            .where(ConversationORM.owner_id == owner_id)
        )
        questions, positive, negative = result.one()
        return questions, positive, negative

    async def last_messages(
        self, conversation_id: UUID, limit: int
    ) -> list[MessageORM]:
        """Последние limit сообщений диалога, от старых к новым."""
        result = await self.session.execute(
            select(MessageORM)
            .where(MessageORM.conversation_id == conversation_id)
            .order_by(MessageORM.created_at.desc(), MessageORM.id.desc())
            .limit(limit)
        )
        # выбирали от новых к старым, чтобы взять именно последние; в промпт
        # сообщения должны идти в порядке разговора
        return list(reversed(result.scalars().all()))

    async def list_for_conversation(self, conversation_id: UUID) -> list[MessageORM]:
        """Все сообщения диалога от старых к новым."""
        result = await self.session.execute(
            select(MessageORM)
            .where(MessageORM.conversation_id == conversation_id)
            .order_by(MessageORM.created_at, MessageORM.id)
        )
        return list(result.scalars().all())

    async def latest_question(self, conversation_id: UUID) -> MessageORM | None:
        result = await self.session.execute(
            select(MessageORM)
            .where(
                MessageORM.conversation_id == conversation_id,
                MessageORM.role == MessageRole.USER,
            )
            .order_by(MessageORM.created_at.desc(), MessageORM.id.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def history_before(
        self, question: MessageORM, limit: int
    ) -> list[MessageORM]:
        result = await self.session.execute(
            select(MessageORM)
            .where(
                MessageORM.conversation_id == question.conversation_id,
                tuple_(MessageORM.created_at, MessageORM.id)
                < (question.created_at, question.id),
            )
            .order_by(MessageORM.created_at.desc(), MessageORM.id.desc())
            .limit(limit)
        )
        return list(reversed(result.scalars().all()))

    async def citations_for_messages(
        self, message_ids: Sequence[UUID]
    ) -> list[CitationORM]:
        """Цитаты сразу всех сообщений одним запросом (а не по запросу на каждое)."""
        if not message_ids:
            return []
        result = await self.session.execute(
            select(CitationORM)
            .where(CitationORM.message_id.in_(message_ids))
            .order_by(CitationORM.message_id, CitationORM.number)
        )
        return list(result.scalars().all())
