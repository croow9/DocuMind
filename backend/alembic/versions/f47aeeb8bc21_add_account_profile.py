"""Add account profiles, upload counts, and password session versions."""

import sqlalchemy as sa

from alembic import op

revision = "f47aeeb8bc21"
down_revision = "d1d5ae52b981"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("display_name", sa.String(40)))
    op.add_column(
        "users",
        sa.Column("token_version", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column(
        "users",
        sa.Column("uploaded_files", sa.Integer(), server_default="0", nullable=False),
    )
    op.execute(
        """
        UPDATE users
        SET uploaded_files = uploads.total
        FROM (
            SELECT owner_id, count(*) AS total
            FROM documents
            WHERE source_type = 'upload'
            GROUP BY owner_id
        ) AS uploads
        WHERE users.id = uploads.owner_id
        """
    )


def downgrade() -> None:
    op.drop_column("users", "uploaded_files")
    op.drop_column("users", "token_version")
    op.drop_column("users", "display_name")
