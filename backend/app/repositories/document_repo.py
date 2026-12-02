from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import DocumentORM
from app.models.document import DocumentStatus


class DocumentRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def get_by_id(self, document_id: UUID, owner_id: UUID) -> DocumentORM | None:
        result = await self.session.execute(
            select(DocumentORM).where(
                DocumentORM.id == document_id,
                DocumentORM.owner_id == owner_id,
            )
        )
        return result.scalar_one_or_none()

    async def get_by_document_id(self, document_id: UUID) -> DocumentORM | None:
        """Достать документ без проверки владельца — только для внутренних задач
        (индексация), пользовательскому коду этот метод недоступен."""
        result = await self.session.execute(
            select(DocumentORM).where(DocumentORM.id == document_id)
        )
        return result.scalar_one_or_none()

    async def list_for_owner(
        self, owner_id: UUID, limit: int = 20, offset: int = 0
    ) -> Sequence[DocumentORM]:
        result = await self.session.execute(
            select(DocumentORM)
            .where(DocumentORM.owner_id == owner_id)
            .order_by(DocumentORM.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        return result.scalars().all()

    async def count_for_owner(self, owner_id: UUID) -> int:
        result = await self.session.execute(
            select(func.count())
            .select_from(DocumentORM)
            .where(DocumentORM.owner_id == owner_id)
        )
        return result.scalar_one()

    async def library_fingerprint(self, owner_id: UUID) -> str | None:
        """Отпечаток готовых документов владельца; None, если ни одного нет.

        Меняется, когда документ добавили, удалили, переиндексировали или он
        перестал быть готовым. Нужны оба числа: удаление старого документа меняет
        количество, но не время, а добавление после удаления сохраняет количество,
        но сдвигает время. Ровно те документы и видит поиск (он берёт только готовые).
        """
        result = await self.session.execute(
            select(func.count(), func.max(DocumentORM.updated_at)).where(
                DocumentORM.owner_id == owner_id,
                DocumentORM.status == DocumentStatus.READY,
            )
        )
        count, latest = result.one()
        if not count:
            return None
        return f"{count}:{latest.isoformat()}"

    async def get_owned_ids(
        self, document_ids: Sequence[UUID], owner_id: UUID
    ) -> set[UUID]:
        """Какие из переданных id существуют и принадлежат этому пользователю."""
        result = await self.session.execute(
            select(DocumentORM.id).where(
                DocumentORM.id.in_(document_ids),
                DocumentORM.owner_id == owner_id,
            )
        )
        return set(result.scalars().all())

    async def create(self, document: DocumentORM) -> DocumentORM:
        self.session.add(document)
        await self.session.flush()
        return document

    async def delete(self, document: DocumentORM) -> None:
        await self.session.delete(document)
