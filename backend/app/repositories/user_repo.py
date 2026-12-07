from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import UserORM


class UserRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def get_by_id(self, user_id: UUID) -> UserORM | None:
        result = await self.session.execute(
            select(UserORM).where(UserORM.id == user_id)
        )
        return result.scalar_one_or_none()

    async def get_by_email(self, user_email: str) -> UserORM | None:
        result = await self.session.execute(
            select(UserORM).where(
                UserORM.email == user_email,
            )
        )
        return result.scalar_one_or_none()

    async def get_by_oauth_identity(
        self, provider: str, subject: str
    ) -> UserORM | None:
        result = await self.session.execute(
            select(UserORM).where(
                UserORM.oauth_provider == provider, UserORM.oauth_subject == subject
            )
        )
        return result.scalar_one_or_none()

    async def create(self, user: UserORM) -> UserORM:
        self.session.add(user)
        await self.session.flush()
        return user

    async def record_upload(self, user_id: UUID) -> None:
        await self.session.execute(
            update(UserORM)
            .where(UserORM.id == user_id)
            .values(uploaded_files=UserORM.uploaded_files + 1)
        )

    async def replace_password(
        self, user_id: UUID, expected_hash: str, new_hash: str
    ) -> int | None:
        result = await self.session.execute(
            update(UserORM)
            .where(UserORM.id == user_id, UserORM.hashed_password == expected_hash)
            .values(hashed_password=new_hash, token_version=UserORM.token_version + 1)
            .returning(UserORM.token_version)
        )
        return result.scalar_one_or_none()
