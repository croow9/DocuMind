import asyncio
import base64
import hashlib
import secrets
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode

import httpx
import jwt
from fastapi import HTTPException, status
from pydantic import TypeAdapter

from app.core.config import settings
from app.schemas.auth import OAuthCode, OAuthProvider
from app.schemas.user import LowerEmail

FLOW_TTL_SECONDS = 600
FLOW_COOKIE_PATH = "/api/v1/auth/oauth"
FLOW_SIGNING_ALGORITHM = "HS256"
_EMAIL = TypeAdapter(LowerEmail)
_INVALID_FLOW = (
    "Запрос на вход истёк или был открыт в другой вкладке. Попробуйте снова."
)


@dataclass(frozen=True)
class OAuthClient:
    authorization_endpoint: str
    token_endpoint: str
    client_id: str
    client_secret: str = field(repr=False)
    scope: str


def get_client(provider: OAuthProvider) -> OAuthClient:
    if provider == OAuthProvider.GOOGLE:
        client = OAuthClient(
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://oauth2.googleapis.com/token",
            settings.google_oauth_client_id,
            settings.google_oauth_client_secret.get_secret_value(),
            "openid email",
        )
    else:
        client = OAuthClient(
            "https://github.com/login/oauth/authorize",
            "https://github.com/login/oauth/access_token",
            settings.github_oauth_client_id,
            settings.github_oauth_client_secret.get_secret_value(),
            "user:email",
        )
    if not client.client_id or not client.client_secret:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Этот способ входа пока недоступен."
        )
    return client


def available_providers() -> list[OAuthProvider]:
    providers = []
    for provider in OAuthProvider:
        try:
            get_client(provider)
        except HTTPException:
            continue
        providers.append(provider)
    return providers


def flow_cookie_name(provider: OAuthProvider) -> str:
    return f"documind_oauth_{provider}"


def redirect_uri(provider: OAuthProvider) -> str:
    return f"{settings.oauth_public_origin}/auth/callback/{provider}"


def start_flow(provider: OAuthProvider, client: OAuthClient) -> tuple[str, str]:
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode()).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
    params = {
        "client_id": client.client_id,
        "redirect_uri": redirect_uri(provider),
        "response_type": "code",
        "scope": client.scope,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    cookie = jwt.encode(
        {
            "type": "oauth_flow",
            "provider": provider,
            "state": state,
            "verifier": verifier,
            "exp": datetime.now(UTC) + timedelta(seconds=FLOW_TTL_SECONDS),
        },
        settings.jwt_secret_key,
        algorithm=FLOW_SIGNING_ALGORITHM,
    )
    return f"{client.authorization_endpoint}?{urlencode(params)}", cookie


def verify_flow(provider: OAuthProvider, state: str, cookie: str) -> str:
    try:
        claims = jwt.decode(
            cookie,
            settings.jwt_secret_key,
            algorithms=[FLOW_SIGNING_ALGORITHM],
            options={"require": ["exp", "state", "verifier"]},
        )
        if (
            claims.get("type") != "oauth_flow"
            or claims.get("provider") != provider
            or not secrets.compare_digest(claims["state"], state)
        ):
            raise jwt.InvalidTokenError("Invalid OAuth flow")
        verifier = claims["verifier"]
        if not isinstance(verifier, str):
            raise jwt.InvalidTokenError("Invalid code verifier")
        return verifier
    except (jwt.PyJWTError, TypeError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, _INVALID_FLOW) from exc


async def provider_identity(
    provider: OAuthProvider, client: OAuthClient, payload: OAuthCode, verifier: str
) -> tuple[str, str]:
    try:
        async with httpx.AsyncClient(timeout=10.0) as http:
            tokens = await http.post(
                client.token_endpoint,
                headers={"Accept": "application/json"},
                data={
                    "client_id": client.client_id,
                    "client_secret": client.client_secret,
                    "code": payload.code,
                    "code_verifier": verifier,
                    "grant_type": "authorization_code",
                    "redirect_uri": redirect_uri(provider),
                },
            )
            if tokens.is_server_error:
                tokens.raise_for_status()
            data = tokens.json()
            if not isinstance(data, dict):
                raise ValueError("Invalid token response")
            access_token = data.get("access_token")
            if (
                not isinstance(access_token, str)
                or not access_token
                or not tokens.is_success
            ):
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST,
                    "Не удалось подтвердить вход. Попробуйте снова.",
                )

            headers = {
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/json",
            }
            if provider == OAuthProvider.GOOGLE:
                # The OpenID UserInfo endpoint authenticates our back-channel access token.
                response = await http.get(
                    "https://openidconnect.googleapis.com/v1/userinfo", headers=headers
                )
                profile: object = response.raise_for_status().json()
                subject = profile.get("sub") if isinstance(profile, dict) else None
                email = (
                    profile.get("email")
                    if isinstance(profile, dict)
                    and profile.get("email_verified") is True
                    else None
                )
            else:
                headers["Accept"] = "application/vnd.github+json"
                headers["X-GitHub-Api-Version"] = "2022-11-28"
                user_reply, emails_reply = await asyncio.gather(
                    http.get("https://api.github.com/user", headers=headers),
                    http.get(
                        "https://api.github.com/user/emails",
                        headers=headers,
                        params={"per_page": 100},
                    ),
                )
                profile = user_reply.raise_for_status().json()
                emails: object = emails_reply.raise_for_status().json()
                user_id = profile.get("id") if isinstance(profile, dict) else None
                subject = str(user_id) if type(user_id) is int and user_id > 0 else None
                email = (
                    next(
                        (
                            item.get("email")
                            for item in emails
                            if isinstance(item, dict)
                            and item.get("verified") is True
                            and item.get("primary") is True
                        ),
                        None,
                    )
                    if isinstance(emails, list)
                    else None
                )
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "Сервис входа сейчас не отвечает. Попробуйте позже.",
        ) from exc

    if not isinstance(subject, str) or not subject or len(subject) > 255:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "Сервис входа не передал данные аккаунта."
        )
    try:
        if not isinstance(email, str) or len(email) > 255:
            raise ValueError("Invalid email")
        return subject, _EMAIL.validate_python(email)
    except ValueError as exc:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Подтвердите основной адрес почты у провайдера и повторите вход.",
        ) from exc
