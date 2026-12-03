"""users.managed_by_school_id — the school that issued a login.

A login is one identity across the platform: the same person can be a teacher
at one school and a parent at another, and the super admin is a login too.
School staff used to be able to reset the password of (or delete) any login
whose email they typed, which let one school take over another school's
accounts, and the platform's.

From here a school manages only the logins it issued itself
(``managed_by_school_id``), and only while that login is used at no other
school (see app/login_owner.py). Logins nobody issued (self sign-up, OAuth) and
logins shared between schools are changed by their owner (Forgot password) or
by the platform.

Backfill: a login whose memberships are all in ONE school, and which is not a
platform admin, is treated as issued by that school, so school offices keep
working for the logins they already hand out. On a fresh database the
memberships table does not exist yet (tenancy-service migrates after auth), so
there is nothing to backfill.
"""

from alembic import op

revision = "0003_login_owner"
down_revision = "0002_demo_visitors"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS managed_by_school_id uuid")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_users_managed_by_school_id "
        "ON users (managed_by_school_id)"
    )
    op.execute(
        """
        DO $$
        BEGIN
          IF to_regclass('public.memberships') IS NOT NULL THEN
            UPDATE users u
               SET managed_by_school_id = one.school_id
              FROM (
                    SELECT user_id, min(school_id::text)::uuid AS school_id
                      FROM memberships
                     GROUP BY user_id
                    HAVING count(DISTINCT school_id) = 1
                   ) one
             WHERE u.id = one.user_id
               AND NOT u.is_superadmin
               AND u.managed_by_school_id IS NULL;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_users_managed_by_school_id")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS managed_by_school_id")
