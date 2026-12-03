"""Retire the school-level "admin" role — fold it into Principal.

The role hierarchy is now Super Admin → Principal → Teacher → Student → Parent →
Accountant → HR → Staff. There is no separate school "admin" role: the Principal is
the top school-scoped authority. Any existing ``admin`` memberships are migrated to
``principal`` here so tokens minted after the rebuild carry a valid role.

Guarded so a user who somehow holds BOTH an admin and a principal membership in the
same school doesn't collide on the (user_id, school_id) uniqueness — the redundant
admin row is dropped first. One statement per execute() (asyncpg).

Revision ID: 0005_admin_role_to_principal
Revises: 0004_subscriptions_activity
Create Date: 2026-07-03
"""
from alembic import op

revision = "0005_admin_role_to_principal"
down_revision = "0004_subscriptions_activity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Alembic connects as the non-superuser app role and `memberships` has FORCE
    # RLS, so without tenant context the policy hides every row. Flip the policy's
    # bypass GUC on for this migration transaction so the UPDATE actually matches.
    op.execute("SELECT set_config('app.bypass_rls', 'on', true)")
    # Drop admin memberships that would collide with an existing principal one.
    op.execute(
        """
        DELETE FROM memberships a
        USING memberships p
        WHERE a.role = 'admin'
          AND p.role = 'principal'
          AND a.user_id = p.user_id
          AND a.school_id = p.school_id
        """
    )
    # Promote the rest.
    op.execute("UPDATE memberships SET role = 'principal' WHERE role = 'admin'")


def downgrade() -> None:
    # Best-effort reversal: principals cannot be told apart from former admins, so
    # this is a no-op. (Roll forward instead of down for role changes.)
    pass
