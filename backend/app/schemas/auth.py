from enum import StrEnum

from pydantic import BaseModel, Field


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class OAuthProvider(StrEnum):
    GOOGLE = "google"
    GITHUB = "github"


class OAuthCode(BaseModel):
    code: str = Field(min_length=1, max_length=4096)
    state: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")


class OAuthStart(BaseModel):
    authorization_url: str


class OAuthSession(Token):
    email: str
