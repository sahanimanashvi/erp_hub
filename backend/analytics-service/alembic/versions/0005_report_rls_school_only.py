"""Report tables: a row belongs to its school and nobody else.

0001 let a row through when its ``school_id`` matched the request's school OR
its owning-user column (``requested_by`` / ``created_by`` / ``owner_user_id`` /
``actor_user_id``) matched the caller. The second half followed a person, not a
school, so for anyone with logins at more than one school, or anyone moved out
of a school:

* ``GET /reports/jobs/{id}`` from School B returned a report exported in
  School A, file contents included (report_jobs.file_content is the report);
* School B's saved-report and schedule lists held the ones they made at A;
* School B's report log listed their actions at A;
* and WITH CHECK accepted a row for any school as long as it named the caller,
  so a write was not held to the caller's school either.

Every report route already works inside one school (routes/reports.py
``_resolve``: a school report needs the caller's school; a platform report is
the super admin's, whose session runs as the platform role). Nothing needs the
user clause, so each policy is now the school alone, written as the shared
``tenant_rls_policy()`` writes it (no OR, so ``school_id`` is an index
condition). Platform rows (``school_id`` NULL) stay reachable only through the
platform role.

Revision ID: 0005_report_rls_school_only
Revises: 0004_schedule_runs
"""
from alembic import op

revision = "0005_report_rls_school_only"
down_revision = "0004_schedule_runs"
branch_labels = None
depends_on = None

_TABLES = [
    ("report_templates", "owner_user_id"),
    ("report_jobs", "requested_by"),
    ("scheduled_reports", "created_by"),
    ("report_audit_logs", "actor_user_id"),
]

_SCHOOL = "school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid"


def upgrade() -> None:
    for table, _ in _TABLES:
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({_SCHOOL}) WITH CHECK ({_SCHOOL})")


def downgrade() -> None:
    # 0001's predicate, less the app.bypass_rls clause that tenancy 0012 retired.
    for table, user_col in _TABLES:
        predicate = (
            f"{_SCHOOL} OR {user_col} = NULLIF(current_setting('app.current_user_id', true), '')::uuid"
        )
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({predicate}) WITH CHECK ({predicate})")
