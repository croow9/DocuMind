from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    EmailStr,
    Field,
)


def normalize_email(email: str) -> str:
    return email.strip().lower()


LowerEmail = Annotated[
    EmailStr,
    BeforeValidator(lambda v: normalize_email(v) if isinstance(v, str) else v),
]


def validate_password_bytes(value: str) -> str:
    if len(value.encode("utf-8")) > 72:
        raise ValueError(
            "Password must not exceed 72 bytes (multi-byte characters like Cyrillic take more space)"
        )
    return value


NewPassword = Annotated[
    str, Field(min_length=8, max_length=72), AfterValidator(validate_password_bytes)
]


class UserCreate(BaseModel):
    email: LowerEmail
    password: NewPassword


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: EmailStr
    created_at: datetime


class AccountRead(UserRead):
    display_name: str | None
    uploaded_files: int
    library_documents: int
    has_password: bool
    questions_count: int
    positive_ratings: int
    negative_ratings: int


class AccountUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    display_name: Annotated[str, Field(min_length=1, max_length=40)] | None


class PasswordChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(min_length=1, max_length=72)
    new_password: NewPassword


class PasswordResetRequest(BaseModel):
    email: LowerEmail


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=1, max_length=2048)
    password: NewPassword
