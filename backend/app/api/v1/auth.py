from typing import Annotated

from fastapi import APIRouter, Depends, status
from fastapi.security import OAuth2PasswordRequestForm

from app.api.deps import SessionDep, UserDep
from app.api.rate_limit import PASSWORD_CHANGE_LIMIT, limit_login, limit_register
from app.schemas.auth import Token
from app.schemas.user import (
    AccountRead,
    AccountUpdate,
    PasswordChange,
    UserCreate,
    UserRead,
)
from app.services.auth_service import AuthService

router = APIRouter(prefix="/auth", tags=["Auth"])


@router.post(
    "/register",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(limit_register)],
)
async def register(user_in: UserCreate, db: SessionDep) -> UserRead:
    """Регистрация. Число регистраций с одного адреса ограничено: сверх лимита 429."""
    service = AuthService(db)
    user = await service.register_new_user(user_in)
    return UserRead.model_validate(user)


@router.post(
    "/login", status_code=status.HTTP_200_OK, dependencies=[Depends(limit_login)]
)
async def login(
    form_data: Annotated[OAuth2PasswordRequestForm, Depends()], db: SessionDep
) -> Token:
    """Вход. Попытки ограничены по адресу и аккаунту (защита от подбора пароля): 429."""
    service = AuthService(db)
    token = await service.authenticate_user(form_data.username, form_data.password)
    return Token(access_token=token)


@router.get("/me")
async def read_account(user: UserDep, db: SessionDep) -> AccountRead:
    return await AuthService(db).read_account(user)


@router.patch("/me")
async def update_account(
    changes: AccountUpdate, user: UserDep, db: SessionDep
) -> AccountRead:
    return await AuthService(db).update_account(user, changes.display_name)


@router.post("/me/password", dependencies=[Depends(PASSWORD_CHANGE_LIMIT)])
async def change_password(
    changes: PasswordChange, user: UserDep, db: SessionDep
) -> Token:
    return Token(access_token=await AuthService(db).change_password(user, changes))
