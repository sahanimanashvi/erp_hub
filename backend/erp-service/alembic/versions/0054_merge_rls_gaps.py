"""join the rls-gaps branch from main with the numbering-to-certificates chain

Revision ID: 0054_merge_rls_gaps
Revises: 0049_rls_gaps, 0053_certificate_documents
Create Date: 2026-09-29 05:38:06.879157
"""
from alembic import op
import sqlalchemy as sa


revision = '0054_merge_rls_gaps'
down_revision = ('0049_rls_gaps', '0053_certificate_documents')
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
