"""Add the owner of each plan

Revision ID: c5a1d7e30f42
Revises: b47e92c6d015
Create Date: 2026-12-26 23:10:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'c5a1d7e30f42'
down_revision: Union[str, Sequence[str], None] = 'b47e92c6d015'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Plans without an owner stay visible to every user."""
    op.add_column('plans', sa.Column('owner_id', postgresql.UUID(as_uuid=True), nullable=True))
    op.create_index(op.f('ix_plans_owner_id'), 'plans', ['owner_id'])


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_plans_owner_id'), table_name='plans')
    op.drop_column('plans', 'owner_id')
