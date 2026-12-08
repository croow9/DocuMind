import enum
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, Text, Uuid, func
from sqlalchemy import Enum as SqlEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class MessageRole(str, enum.Enum):
    USER = "user"
    ASSISTANT = "assistant"


type FeedbackValue = Literal["up", "down"]


class MessageORM(Base):
    __tablename__ = "messages"
    __table_args__ = (
        CheckConstraint(
            "feedback IS NULL OR (role = 'assistant' AND feedback IN ('up', 'down'))",
            name="ck_messages_assistant_feedback",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    conversation_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("conversations.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[MessageRole] = mapped_column(
        SqlEnum(
            MessageRole,
            native_enum=False,
            values_callable=lambda e: [item.value for item in e],
        )
    )
    content: Mapped[str] = mapped_column(Text)
    feedback: Mapped[FeedbackValue | None] = mapped_column(String(4))
    search_scope: Mapped[dict[str, object] | None] = mapped_column(JSONB)
    reply_to: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("messages.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
