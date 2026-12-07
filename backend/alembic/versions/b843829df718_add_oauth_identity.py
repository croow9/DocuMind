"""Add Google and GitHub identities.

Revision ID: b843829df718
Revises: a6c5e938724b
"""

import sqlalchemy as sa

from alembic import op

revision = "b843829df718"
down_revision = "a6c5e938724b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("oauth_provider", sa.String(16)))
    op.add_column("users", sa.Column("oauth_subject", sa.String(255)))
    op.alter_column(
        "users", "hashed_password", existing_type=sa.String(255), nullable=True
    )
    op.create_unique_constraint(
        "uq_users_oauth_identity", "users", ["oauth_provider", "oauth_subject"]
    )
    op.create_check_constraint(
        "ck_users_oauth_identity_complete",
        "users",
        "(oauth_provider IS NULL) = (oauth_subject IS NULL)",
    )
    op.create_check_constraint(
        "ck_users_has_credentials",
        "users",
        "hashed_password IS NOT NULL OR oauth_subject IS NOT NULL",
    )


def downgrade() -> None:
    # PostgreSQL refuses this downgrade if an account still relies on OAuth.
    op.alter_column(
        "users", "hashed_password", existing_type=sa.String(255), nullable=False
    )
    op.drop_constraint("ck_users_has_credentials", "users", type_="check")
    op.drop_constraint("ck_users_oauth_identity_complete", "users", type_="check")
    op.drop_constraint("uq_users_oauth_identity", "users", type_="unique")
    op.drop_column("users", "oauth_subject")
    op.drop_column("users", "oauth_provider")
