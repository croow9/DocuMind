from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import SiteCounterORM, SiteVisitorORM, UserORM

QUESTIONS = "questions"


@dataclass(frozen=True)
class SiteUsage:
    visitors: int
    visitors_today: int
    accounts: int
    questions: int


class SiteUsageRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def record_visit(self, visitor_id: UUID) -> None:
        today = datetime.now(UTC).date()
        statement = insert(SiteVisitorORM).values(id=visitor_id, last_seen_on=today)
        await self.session.execute(
            statement.on_conflict_do_update(
                index_elements=[SiteVisitorORM.id],
                set_={"last_seen_on": statement.excluded.last_seen_on},
                where=SiteVisitorORM.last_seen_on < today,
            )
        )

    async def increment_questions(self) -> None:
        await self.session.execute(
            insert(SiteCounterORM)
            .values(name=QUESTIONS, value=1)
            .on_conflict_do_update(
                index_elements=[SiteCounterORM.name],
                set_={"value": SiteCounterORM.value + 1},
            )
        )

    async def read(self) -> SiteUsage:
        today = datetime.now(UTC).date()
        result = await self.session.execute(
            select(
                select(func.count()).select_from(SiteVisitorORM).scalar_subquery(),
                select(func.count())
                .where(SiteVisitorORM.last_seen_on == today)
                .scalar_subquery(),
                select(func.count()).select_from(UserORM).scalar_subquery(),
                select(SiteCounterORM.value)
                .where(SiteCounterORM.name == QUESTIONS)
                .scalar_subquery(),
            )
        )
        visitors, visitors_today, accounts, questions = result.one()
        return SiteUsage(visitors, visitors_today, accounts, questions or 0)
