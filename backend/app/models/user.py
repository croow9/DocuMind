from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class UserORM(Base):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint(
            "oauth_provider", "oauth_subject", name="uq_users_oauth_identity"
        ),
        CheckConstraint(
            "(oauth_provider IS NULL) = (oauth_subject IS NULL)",
            name="ck_users_oauth_identity_complete",
        ),
        CheckConstraint(
            "hashed_password IS NOT NULL OR oauth_subject IS NOT NULL",
            name="ck_users_has_credentials",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    display_name: Mapped[str | None] = mapped_column(String(40))
    hashed_password: Mapped[str | None] = mapped_column(String(255))
    oauth_provider: Mapped[str | None] = mapped_column(String(16))
    oauth_subject: Mapped[str | None] = mapped_column(String(255))
    token_version: Mapped[int] = mapped_column(server_default="0")
    uploaded_files: Mapped[int] = mapped_column(server_default="0")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
