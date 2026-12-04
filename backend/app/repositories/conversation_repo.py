from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ConversationORM, MessageORM


class ConversationRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def get_by_id(
        self, conversation_id: UUID, owner_id: UUID
    ) -> ConversationORM | None:
        result = await self.session.execute(
            select(ConversationORM).where(
                ConversationORM.id == conversation_id,
                ConversationORM.owner_id == owner_id,
            )
        )
        return result.scalar_one_or_none()

    async def list_for_owner(
        self, owner_id: UUID, limit: int = 20, offset: int = 0, query: str = ""
    ) -> Sequence[ConversationORM]:
        conversations = select(ConversationORM).where(
            ConversationORM.owner_id == owner_id
        )
        if query:
            message_matches = (
                select(MessageORM.id)
                .where(
                    MessageORM.conversation_id == ConversationORM.id,
                    MessageORM.content.icontains(query, autoescape=True),
                )
                .exists()
            )
            conversations = conversations.where(
                or_(
                    ConversationORM.title.icontains(query, autoescape=True),
                    message_matches,
                )
            )
        result = await self.session.execute(
            conversations
            # id добавлен, чтобы порядок при равных датах был одинаковым от
            # запроса к запросу: иначе страницы могли бы пересекаться
            .order_by(
                ConversationORM.pinned.desc(),
                ConversationORM.created_at.desc(),
                ConversationORM.id,
            )
            .limit(limit)
            .offset(offset)
        )
        return result.scalars().all()

    async def create(self, conversation: ConversationORM) -> ConversationORM:
        self.session.add(conversation)
        await self.session.flush()
        return conversation

    async def delete(self, conversation: ConversationORM) -> None:
        # сообщения и цитаты удалит сама база (ON DELETE CASCADE)
        await self.session.delete(conversation)
