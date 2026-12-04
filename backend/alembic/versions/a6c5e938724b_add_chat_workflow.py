"""Persist pinned chats, turn relationships, search scope, and PDF page numbers."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "a6c5e938724b"
down_revision = "f47aeeb8bc21"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column("pinned", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column("messages", sa.Column("search_scope", postgresql.JSONB()))
    op.add_column("messages", sa.Column("reply_to", sa.Uuid()))
    op.create_foreign_key(
        "fk_messages_reply_to",
        "messages",
        "messages",
        ["reply_to"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_messages_reply_to", "messages", ["reply_to"])
    op.add_column("chunks", sa.Column("page_number", sa.Integer()))
    op.add_column("citations", sa.Column("page_number", sa.Integer()))


def downgrade() -> None:
    op.drop_column("citations", "page_number")
    op.drop_column("chunks", "page_number")
    op.drop_index("ix_messages_reply_to", table_name="messages")
    op.drop_constraint("fk_messages_reply_to", "messages", type_="foreignkey")
    op.drop_column("messages", "reply_to")
    op.drop_column("messages", "search_scope")
    op.drop_column("conversations", "pinned")
