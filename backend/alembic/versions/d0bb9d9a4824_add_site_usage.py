"""Add persistent site statistics.

Revision ID: d0bb9d9a4824
Revises: c49ad7d0f298
"""

import sqlalchemy as sa

from alembic import op

revision = "d0bb9d9a4824"
down_revision = "c49ad7d0f298"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "site_visitors",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("last_seen_on", sa.Date(), nullable=False),
    )
    op.create_index("ix_site_visitors_last_seen_on", "site_visitors", ["last_seen_on"])
    op.create_table(
        "site_counters",
        sa.Column("name", sa.String(32), primary_key=True),
        sa.Column("value", sa.BigInteger(), nullable=False),
        sa.CheckConstraint("value >= 0", name="ck_site_counters_nonnegative"),
    )
    op.execute(
        "INSERT INTO site_counters (name, value) "
        "SELECT 'questions', COUNT(*) FROM messages WHERE role = 'user'"
    )


def downgrade() -> None:
    op.drop_table("site_counters")
    op.drop_index("ix_site_visitors_last_seen_on", table_name="site_visitors")
    op.drop_table("site_visitors")
