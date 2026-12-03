"""Security regression: a report row belongs to its school and nobody else.

The report tables' policies used to let a row through for its school OR for
the user who made it. A login at two schools could then read, from School B, a
report exported at School A (file contents included), list A's saved reports
and schedules, delete A's schedule, and read A's report log. Live check before
0005: all of those succeeded; after: 404 / absent (see the security notes).
"""
from __future__ import annotations

import importlib.util
import re
from pathlib import Path

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
TABLES = {"report_templates", "report_jobs", "scheduled_reports", "report_audit_logs"}


def _load(name: str):
    spec = importlib.util.spec_from_file_location(name, VERSIONS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _Op:
    def __init__(self) -> None:
        self.sql: list[str] = []

    def execute(self, stmt) -> None:
        self.sql.append(str(stmt))


def _upgrade_sql() -> list[str]:
    module = _load("0005_report_rls_school_only")
    op = _Op()
    module.op = op
    module.upgrade()
    return op.sql


def test_every_report_table_gets_a_school_only_policy() -> None:
    created = {}
    for stmt in _upgrade_sql():
        m = re.match(
            r"CREATE POLICY tenant_isolation ON (\w+) USING \((.*)\) WITH CHECK \((.*)\)$", stmt,
        )
        if m:
            created[m.group(1)] = (m.group(2), m.group(3))
    assert set(created) == TABLES
    for table, (using, check) in created.items():
        assert using == check, table
        assert "current_user_id" not in using, table
        assert " OR " not in using.upper(), table
        assert "bypass_rls" not in using, table
        assert using.startswith("school_id = "), table


def test_each_policy_is_dropped_before_it_is_made_again() -> None:
    sql = _upgrade_sql()
    for table in TABLES:
        drop = sql.index(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        create = next(
            i for i, s in enumerate(sql)
            if s.startswith(f"CREATE POLICY tenant_isolation ON {table} ")
        )
        assert drop < create


def test_0005_is_the_head_after_0004() -> None:
    module = _load("0005_report_rls_school_only")
    assert module.down_revision == "0004_schedule_runs"
    later = [
        p.name for p in VERSIONS.glob("*.py")
        if re.search(
            r'down_revision\s*=\s*"0005_report_rls_school_only"', p.read_text(encoding="utf-8"),
        )
    ]
    # A later migration is fine, as long as it does not bring the user clause back.
    for name in later:
        src = (VERSIONS / name).read_text(encoding="utf-8")
        assert "current_user_id" not in src, name
