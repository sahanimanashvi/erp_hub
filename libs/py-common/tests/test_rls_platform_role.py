"""Security/scale regression: cross-school access goes through the platform role.

Tenant policies used to end in ``OR current_setting('app.bypass_rls') = 'on'``.
That OR kept Postgres from using ``school_id`` as an index condition (each
RLS-only query read every school's rows), and the bypass was a setting the app
role could switch on for itself. tenancy-service 0012_rls_platform_role
removed the clause from every policy, so the setting now does nothing; code
that still sets it would silently see no rows from other schools. These tests
keep it from coming back.
"""

from __future__ import annotations

import asyncio
import importlib.util
import re
from pathlib import Path

import pytest

from skolar_common import database

ROOT = Path(__file__).resolve().parents[3]

# content-service has its own database with its own policies (owner_school_id),
# which 0012 does not touch: its bypass setting still applies there.
_ALLOWED = ("backend/content-service/",)


def _app_sources():
    for base in (ROOT / "backend", ROOT / "libs" / "py-common" / "skolar_common"):
        for path in base.rglob("*.py"):
            rel = path.relative_to(ROOT).as_posix()
            if "/tests/" in rel or "/alembic/" in rel or rel.startswith(_ALLOWED):
                continue
            yield rel, path.read_text(encoding="utf-8", errors="replace")


def test_no_app_code_turns_on_the_retired_bypass_setting() -> None:
    offenders = [
        rel for rel, src in _app_sources()
        if re.search(
            r"set_config\(\s*'app\.bypass_rls'\s*,\s*'on'|SET\s+(LOCAL\s+)?app\.bypass_rls",
            src, re.IGNORECASE,
        )
    ]
    assert offenders == [], f"use skolar_common.database.enter_platform_scope instead: {offenders}"


class _Session:
    def __init__(self) -> None:
        self.sql: list[str] = []

    async def execute(self, stmt, params=None):
        self.sql.append(str(stmt))


def test_platform_scope_switches_role_for_this_transaction_only() -> None:
    s = _Session()
    asyncio.run(database.enter_platform_scope(s))
    assert s.sql == [f"SET LOCAL ROLE {database.PLATFORM_ROLE}"]


def test_tenant_session_bypass_uses_the_role_not_a_setting() -> None:
    sessions: list[_Session] = []

    class _Begin:
        async def __aenter__(self):
            return None

        async def __aexit__(self, *a):
            return False

    class _Factory:
        def __call__(self):
            s = _Session()
            s.begin = lambda: _Begin()
            sessions.append(s)
            return self._ctx(s)

        class _ctx:
            def __init__(self, s):
                self.s = s

            async def __aenter__(self):
                return self.s

            async def __aexit__(self, *a):
                return False

    async def go():
        async with database.tenant_session(_Factory(), bypass_rls=True):
            pass

    asyncio.run(go())
    (s,) = sessions
    assert any("SET LOCAL ROLE" in q for q in s.sql)
    assert not any("bypass_rls" in q for q in s.sql)


@pytest.mark.parametrize("bad", ["Skolar", "x; drop role y", "a-b", ""])
def test_the_role_name_must_be_a_plain_identifier(monkeypatch, bad) -> None:
    monkeypatch.setenv("DB_PLATFORM_ROLE", bad)
    spec = importlib.util.spec_from_file_location("_db_probe", database.__file__)
    module = importlib.util.module_from_spec(spec)
    with pytest.raises(RuntimeError):
        spec.loader.exec_module(module)


def test_the_migration_strips_exactly_the_clause_postgres_prints() -> None:
    path = ROOT / "backend/tenancy-service/alembic/versions/0012_rls_platform_role.py"
    src = path.read_text(encoding="utf-8")
    # What pg_get_expr prints for the old clause (verified against Postgres 16).
    assert "\" OR (current_setting('app.bypass_rls'::text, true) = 'on'::text)\"" in src
    fn = src[src.index("POLICY_FN = f\"\"\""):src.index("POLICY_FN_PREVIOUS")]
    assert "bypass_rls" not in fn
    assert " OR " not in fn.split("CREATE POLICY", 1)[1].split("$f$", 1)[0]
