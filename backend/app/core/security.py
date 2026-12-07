from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import bcrypt
import jwt

from app.core.config import settings

BCRYPT_MAX_BYTES = 72


def hash_password(password: str) -> str:
    return bcrypt.hashpw(
        password.encode("utf-8"),
        bcrypt.gensalt(),
    ).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    plain_bytes = plain.encode("utf-8")
    if len(plain_bytes) > BCRYPT_MAX_BYTES:
        return False
    return bcrypt.checkpw(plain_bytes, hashed.encode("utf-8"))


def create_access_token(user_id: UUID, *, version: int = 0) -> str:
    now = datetime.now(UTC)

    payload: dict[str, Any] = {
        "sub": str(user_id),
        "type": "access",
        "ver": version,
        "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_expire_minutes),
    }

    return jwt.encode(
        payload,
        settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
    )


def access_token_identity(token: str) -> tuple[UUID, int]:
    """Return the user and credential version from a verified access token."""
    return _token_identity(token, "access")


def create_password_reset_token(user_id: UUID, version: int) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "sub": str(user_id),
            "type": "password_reset",
            "ver": version,
            "iat": now,
            "exp": now + timedelta(minutes=20),
        },
        settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
    )


def password_reset_identity(token: str) -> tuple[UUID, int]:
    return _token_identity(token, "password_reset")


def _token_identity(token: str, kind: str) -> tuple[UUID, int]:
    payload: dict[str, Any] = jwt.decode(
        token,
        settings.jwt_secret_key,
        algorithms=[settings.jwt_algorithm],
    )
    if payload.get("type") != kind or (
        kind == "password_reset" and "exp" not in payload
    ):
        raise jwt.InvalidTokenError("Unexpected token type or missing expiration")
    version = payload.get("ver", 0)
    if type(version) is not int or version < 0:
        raise jwt.InvalidTokenError("Invalid token version")
    try:
        return UUID(payload["sub"]), version
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise jwt.InvalidTokenError("Invalid token subject") from exc


def decode_access_token(token: str) -> UUID:
    """Raise jwt.InvalidTokenError (incl. expired) on any invalid token."""
    user_id, _ = access_token_identity(token)
    return user_id
