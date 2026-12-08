"""Add optional feedback for assistant messages.

Revision ID: c49ad7d0f298
Revises: b843829df718
"""

import sqlalchemy as sa

from alembic import op

revision = "c49ad7d0f298"
down_revision = "b843829df718"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("messages", sa.Column("feedback", sa.String(4), nullable=True))
    op.create_check_constraint(
        "ck_messages_assistant_feedback",
        "messages",
        "feedback IS NULL OR (role = 'assistant' AND feedback IN ('up', 'down'))",
    )


def downgrade() -> None:
    op.drop_constraint("ck_messages_assistant_feedback", "messages", type_="check")
    op.drop_column("messages", "feedback")
