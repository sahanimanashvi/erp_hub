"""Row-level security on audit_events.

0024 created the audit trail without enabling the tenant policy every other
school-scoped table carries, so a principal scoped to school B could read
school A's log (GET /api/erp/audit returned every school's rows). The route now
filters by the token's school as well, but the table itself must refuse: put it
under the same ``tenant_isolation`` policy as students, staff and the rest.

Revision ID: 0042_audit_events_rls
Revises: 0041_exam_schedule_published
Create Date: 2026-09-15
"""
from alembic import op

revision = "0042_audit_events_rls"
down_revision = "0041_exam_schedule_published"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SELECT tenant_rls_policy('audit_events')")


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON audit_events")
    op.execute("ALTER TABLE audit_events NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE audit_events DISABLE ROW LEVEL SECURITY")
