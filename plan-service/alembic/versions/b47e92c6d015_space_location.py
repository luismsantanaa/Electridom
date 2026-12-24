"""Add the floor and sheet origin of each space

Revision ID: b47e92c6d015
Revises: 8c1f0a2d7b34
Create Date: 2026-12-24 17:10:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'b47e92c6d015'
down_revision: Union[str, Sequence[str], None] = '8c1f0a2d7b34'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        'detected_spaces',
        sa.Column('location', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('detected_spaces', 'location')
