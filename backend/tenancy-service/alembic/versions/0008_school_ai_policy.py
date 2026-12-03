"""Per-school AI policy, as the central control plane last set it.

The control plane owns plans, subscriptions and AI allowances for every school
on every server. It pushes the part a school's own server needs to act on into
``schools.ai_policy`` — whether AI is on, which features the plan includes, the
monthly token allowances and the free-trial chat count — so the school's AI
service can refuse a feature or skip the trial without asking the central
server on every request.

NULL means "never set": the school behaves exactly as before this column
existed (AI on, the default free trial).

Also widens nothing, but drops the fixed plan list from the application layer:
plans are now defined centrally, so a plan code is any short slug.

Revision ID: 0008_school_ai_policy
Revises: 0007_school_contact_fields
Create Date: 2026-09-21
"""
from alembic import op

revision = "0008_school_ai_policy"
down_revision = "0007_school_contact_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE schools ADD COLUMN IF NOT EXISTS ai_policy jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE schools DROP COLUMN IF EXISTS ai_policy")
