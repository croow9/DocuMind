from typing import Annotated

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Request,
    Response,
    status,
)
from fastapi.security import OAuth2PasswordRequestForm

from app.api.deps import CacheDep, SessionDep, UserDep
from app.api.rate_limit import (
    HOUR,
    LOGIN_PER_IP,
    PASSWORD_CHANGE_LIMIT,
    RateLimit,
    client_ip,
    limit_login,
    limit_register,
)
from app.core.config import settings
from app.schemas.auth import OAuthCode, OAuthProvider, OAuthSession, OAuthStart, Token
from app.schemas.user import (
    AccountRead,
    AccountUpdate,
    PasswordChange,
    PasswordResetConfirm,
    PasswordResetRequest,
    UserCreate,
    UserRead,
)
from app.services.auth_service import AuthService
from app.services.oauth_service import (
    FLOW_COOKIE_PATH,
    FLOW_TTL_SECONDS,
    available_providers,
    flow_cookie_name,
    get_client,
    provider_identity,
    start_flow,
    verify_flow,
)
from app.services.password_mail import send_password_reset

router = APIRouter(prefix="/auth", tags=["Auth"])
RESET_MAIL_LIMIT = RateLimit("password-reset-mail", 5, HOUR, "письма для сброса пароля")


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


@router.post("/password/forgot", status_code=status.HTTP_202_ACCEPTED)
async def forgot_password(
    payload: PasswordResetRequest,
    request: Request,
    background: BackgroundTasks,
    db: SessionDep,
    cache: CacheDep,
) -> Response:
    if not settings.smtp_host or not settings.smtp_from:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Восстановление по почте пока недоступно.",
        )
    await RESET_MAIL_LIMIT.check(cache, client_ip(request))
    token = await AuthService(db).password_reset_token(payload.email)
    if token:
        background.add_task(send_password_reset, payload.email, token)
    return Response(
        status_code=status.HTTP_202_ACCEPTED, headers={"Cache-Control": "no-store"}
    )


@router.post("/password/reset", status_code=status.HTTP_204_NO_CONTENT)
async def reset_password(
    payload: PasswordResetConfirm, request: Request, db: SessionDep, cache: CacheDep
) -> None:
    await LOGIN_PER_IP.check(cache, client_ip(request))
    await AuthService(db).reset_password(payload.token, payload.password)


def require_oauth_origin(request: Request) -> None:
    if request.headers.get("origin") != settings.oauth_public_origin:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"Для входа через внешний аккаунт откройте DocuMind по адресу {settings.oauth_public_origin}.",
        )


@router.get("/oauth/providers")
async def oauth_providers() -> list[OAuthProvider]:
    return available_providers()


@router.post("/oauth/{provider}/start", dependencies=[Depends(require_oauth_origin)])
async def oauth_start(provider: OAuthProvider, response: Response) -> OAuthStart:
    authorization_url, cookie = start_flow(provider, get_client(provider))
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(
        flow_cookie_name(provider),
        cookie,
        max_age=FLOW_TTL_SECONDS,
        path=FLOW_COOKIE_PATH,
        httponly=True,
        secure=settings.oauth_public_origin.startswith("https://"),
        samesite="lax",
    )
    return OAuthStart(authorization_url=authorization_url)


@router.post("/oauth/{provider}/complete", dependencies=[Depends(require_oauth_origin)])
async def oauth_complete(
    provider: OAuthProvider,
    payload: OAuthCode,
    request: Request,
    response: Response,
    db: SessionDep,
    cache: CacheDep,
) -> OAuthSession:
    client = get_client(provider)
    cookie = flow_cookie_name(provider)
    verifier = verify_flow(provider, payload.state, request.cookies.get(cookie, ""))
    await LOGIN_PER_IP.check(cache, client_ip(request))
    subject, email = await provider_identity(provider, client, payload, verifier)
    session = await AuthService(db).sign_in_with_provider(provider, subject, email)
    response.headers["Cache-Control"] = "no-store"
    response.delete_cookie(
        cookie,
        path=FLOW_COOKIE_PATH,
        httponly=True,
        secure=settings.oauth_public_origin.startswith("https://"),
    )
    return session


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
