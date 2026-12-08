import asyncio

import jwt
from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    create_access_token,
    create_password_reset_token,
    hash_password,
    password_reset_identity,
    verify_password,
)
from app.models import UserORM
from app.repositories.document_repo import DocumentRepository
from app.repositories.message_repo import MessageRepository
from app.repositories.user_repo import UserRepository
from app.schemas.auth import OAuthProvider, OAuthSession
from app.schemas.user import AccountRead, PasswordChange, UserCreate, normalize_email


class AuthService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.user_repo = UserRepository(session)

    async def register_new_user(self, user_data: UserCreate) -> UserORM:
        hashed_pwd = hash_password(user_data.password)

        new_user = UserORM(email=user_data.email, hashed_password=hashed_pwd)

        try:
            await self.user_repo.create(new_user)
            await self.session.commit()
        except IntegrityError as e:
            await self.session.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Пользователь с таким email уже зарегистрирован",
            ) from e

        return new_user

    async def authenticate_user(self, email: str, password_raw: str) -> str:
        user = await self.user_repo.get_by_email(normalize_email(email))

        if (
            user is None
            or user.hashed_password is None
            or not verify_password(password_raw, user.hashed_password)
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Неверная почта или пароль",
                headers={"WWW-Authenticate": "Bearer"},
            )

        return create_access_token(user.id, version=user.token_version)

    async def sign_in_with_provider(
        self, provider: OAuthProvider, subject: str, email: str
    ) -> OAuthSession:
        user = await self.user_repo.get_by_oauth_identity(provider, subject)
        if user is None:
            user = UserORM(email=email, oauth_provider=provider, oauth_subject=subject)
            try:
                await self.user_repo.create(user)
                await self.session.commit()
            except IntegrityError as exc:
                await self.session.rollback()
                # Another callback may have just created this identity. A matching
                # email alone is insufficient to sign in to an existing account.
                user = await self.user_repo.get_by_oauth_identity(provider, subject)
                if user is None:
                    if await self.user_repo.get_by_email(email) is None:
                        raise
                    raise HTTPException(
                        status.HTTP_409_CONFLICT,
                        "Этот адрес уже используется в DocuMind. Войдите способом, которым создали аккаунт.",
                    ) from exc

        return OAuthSession(
            email=user.email,
            access_token=create_access_token(user.id, version=user.token_version),
        )

    async def read_account(self, user: UserORM) -> AccountRead:
        documents = await DocumentRepository(self.session).count_for_owner(user.id)
        questions, positive, negative = await MessageRepository(
            self.session
        ).activity_counts(user.id)
        return AccountRead(
            id=user.id,
            email=user.email,
            created_at=user.created_at,
            display_name=user.display_name,
            uploaded_files=user.uploaded_files,
            library_documents=documents,
            has_password=user.hashed_password is not None,
            questions_count=questions,
            positive_ratings=positive,
            negative_ratings=negative,
        )

    async def update_account(self, user: UserORM, name: str | None) -> AccountRead:
        user.display_name = name
        await self.session.commit()
        return await self.read_account(user)

    async def change_password(self, user: UserORM, change: PasswordChange) -> str:
        expected_hash = user.hashed_password
        if expected_hash is None:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "Вход настроен через внешний аккаунт"
            )
        valid = await asyncio.to_thread(
            verify_password, change.current_password, expected_hash
        )
        if not valid:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Неверный текущий пароль")
        if change.current_password == change.new_password:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "Новый пароль совпадает с текущим"
            )
        new_hash = await asyncio.to_thread(hash_password, change.new_password)
        version = await self.user_repo.replace_password(
            user.id, expected_hash, new_hash
        )
        if version is None:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "Пароль уже изменился. Войдите снова."
            )
        await self.session.commit()
        return create_access_token(user.id, version=version)

    async def password_reset_token(self, email: str) -> str | None:
        user = await self.user_repo.get_by_email(email)
        if user is None or user.hashed_password is None:
            return None
        return create_password_reset_token(user.id, user.token_version)

    async def reset_password(self, token: str, password: str) -> None:
        invalid = HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Ссылка истекла или уже использована. Запросите новую.",
        )
        try:
            user_id, token_version = password_reset_identity(token)
        except jwt.InvalidTokenError as error:
            raise invalid from error
        user = await self.user_repo.get_by_id(user_id)
        if (
            user is None
            or user.hashed_password is None
            or user.token_version != token_version
        ):
            raise invalid
        new_hash = await asyncio.to_thread(hash_password, password)
        if (
            await self.user_repo.replace_password(
                user.id, user.hashed_password, new_hash
            )
            is None
        ):
            raise invalid
        await self.session.commit()
