"""Super admin Reports stay platform-wide when a school is picked in the Topbar.

The picker swaps the super admin's token for one carrying the school (``sch``),
so Communication and the assistant act inside it. Reports followed it: the
catalog turned into that school's categories, every platform category in the
sidebar opened the school's Overview, and a platform report refused to run
("no school selected") under a heading that said platform-scoped. A super
admin's Reports now ignore the picked school, the way /api/analytics/platform
does; a principal's are untouched.
"""

from __future__ import annotations

import contextlib
import os
import uuid
from datetime import timedelta
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app import deps  # noqa: E402
from app.api.routes import reports as routes  # noqa: E402
from app.schemas_reports import GenerateRequest, PrintedRequest  # noqa: E402
from app.settings import get_settings  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from skolar_common.security import create_token, decode_token  # noqa: E402

S = get_settings()
SCHOOL = str(uuid.uuid4())
_REQ = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))


def _superadmin(school: str | None = SCHOOL) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=school, role=Role.SUPERADMIN, email="ops@skolarbot.com")


def _principal() -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.PRINCIPAL)


class _Audit:
    rows: list[dict] = []
    listed: dict = {}

    def __init__(self, _db):
        pass

    async def recent(self, **_kw):
        return []

    async def record(self, **kw):
        _Audit.rows.append(kw)

    async def list(self, **kw):
        _Audit.listed = kw
        return []


@pytest.fixture
def audit(monkeypatch):
    _Audit.rows, _Audit.listed = [], {}
    routes._CLAIMS.clear()
    monkeypatch.setattr(routes, "AuditRepository", _Audit)
    return _Audit


async def test_the_catalog_is_the_platforms_with_a_school_picked():
    cat = await routes.get_catalog(principal=_superadmin())
    assert cat["scope"] == "platform"
    assert any(c["key"] == "platform_overview" for c in cat["categories"])
    # A principal's catalog is still their school's.
    assert (await routes.get_catalog(principal=_principal()))["scope"] == "school"


async def test_a_platform_report_runs_without_the_picked_school(monkeypatch, audit):
    seen: dict = {}

    async def gen(_client, _settings, *, report, token, school_id, filters, generated_by):
        seen.update(token=token, school_id=school_id)
        return {"reportKey": report.key, "rows": []}

    monkeypatch.setattr(routes.engine, "generate", gen)
    picked = _superadmin()
    scoped = create_token(subject=picked.user_id, secret=S.jwt_secret_key, algorithm=S.jwt_algorithm,
                          expires_delta=timedelta(minutes=5), token_type="access",
                          extra_claims={"sch": SCHOOL, "role": "superadmin"})
    await routes.generate_report(GenerateRequest(reportKey="tenants.list"), _REQ, picked, scoped, None)
    # Downstream services are asked without the school, so none of them narrows
    # the answer to it.
    claims = decode_token(seen["token"], secret=S.jwt_secret_key, algorithms=[S.jwt_algorithm])
    assert "sch" not in claims and claims["role"] == "superadmin"
    assert seen["school_id"] is None
    # And it is logged as the platform's report, not the school's.
    assert audit.rows and audit.rows[0]["school_id"] is None and audit.rows[0]["platform_scope"] is True


async def test_printing_a_platform_report_with_a_school_picked_is_recorded(audit):
    await routes.report_printed(PrintedRequest(reportKey="tenants.list"), _REQ, _superadmin(), None)
    assert [r["action"] for r in audit.rows] == ["report.printed"]


async def test_a_principal_still_cannot_run_platform_reports(audit):
    with pytest.raises(ForbiddenError):
        await routes.report_printed(PrintedRequest(reportKey="tenants.list"), _REQ, _principal(), None)


async def test_recent_reports_are_the_platforms_with_a_school_picked(audit):
    await routes.list_audit(principal=_superadmin(), db=None)
    assert _Audit.listed["platform_only"] is True
    await routes.list_audit(principal=_principal(), db=None)
    assert _Audit.listed["platform_only"] is False


async def test_the_report_tables_are_read_as_the_platform(monkeypatch):
    opened: list[dict] = []

    @contextlib.asynccontextmanager
    async def fake_session(_factory, **kw):
        opened.append(kw)
        yield "session"

    monkeypatch.setattr(deps, "tenant_session", fake_session)
    monkeypatch.setattr(deps, "_session_factory", object())
    for who in (_superadmin(), _principal()):
        async for _ in deps.get_reports_db(who):
            pass
    sa, head = opened
    # Schedules, saved reports and the log are the platform's for the super admin…
    assert sa["school_id"] is None and sa["bypass_rls"] is True
    # …and the school's, under RLS, for its principal.
    assert head["school_id"] == SCHOOL and head["bypass_rls"] is False


# ---- The live flag is what the sidebar trusts --------------------------------

def test_a_live_platform_report_has_a_handler_that_builds_it():
    """The super admin's sidebar lists a Reports category only when the catalog
    has a live report in it (as the principal's does), so a live flag on a
    report nothing builds would bring back a category that opens on "not built
    yet". School Health's Login Activity was one."""
    from app.reports import catalog, engine

    for r in catalog.REPORTS:
        if r.scope == catalog.PLATFORM and r.live:
            assert r.category in engine._HANDLERS, r.key


def test_the_unbuilt_platform_categories_have_no_live_report():
    from app.reports import catalog

    cat = catalog.catalog_for(is_superadmin=True, has_school=False)
    built = {c["key"] for c in cat["categories"] if any(r["live"] for r in c["reports"])}
    assert built.isdisjoint({"school_health", "support_tickets", "comm_delivery", "api_integration",
                             "service_health", "custom_platform"})
    assert {"platform_overview", "tenants", "subscription_revenue", "module_usage", "user_activity",
            "security_audit"} <= built


# ---- saved reports and schedules: the platform's own, not every school's ----
# A super admin's session bypasses RLS, and these lists had no filter of their
# own, so the platform Reports page listed every school's saved reports and
# schedules alongside the platform's.
class _Recorder:
    def __init__(self):
        self.stmt = None

    async def execute(self, stmt):
        self.stmt = stmt
        return SimpleNamespace(scalars=lambda: [])


@pytest.mark.parametrize("repo_name", ["TemplateRepository", "ScheduleRepository"])
async def test_the_repositories_can_keep_to_platform_rows(repo_name):
    from app import repositories

    db = _Recorder()
    await getattr(repositories, repo_name)(db).list(platform_only=True)
    assert "platform_scope IS true" in str(db.stmt.compile(compile_kwargs={"literal_binds": True}))
    await getattr(repositories, repo_name)(db).list()
    # Unfiltered for everyone else: RLS already scopes a school's own session.
    assert "WHERE" not in str(db.stmt)


@pytest.mark.parametrize("who, platform", [("superadmin", True), ("principal", False)])
async def test_a_super_admin_lists_only_platform_templates_and_schedules(monkeypatch, who, platform):
    seen = {}

    class _Repo:
        def __init__(self, db):
            pass

        async def list(self, *, platform_only=False):
            seen.setdefault("calls", []).append(platform_only)
            return []

    monkeypatch.setattr(routes, "TemplateRepository", _Repo)
    monkeypatch.setattr(routes, "ScheduleRepository", _Repo)
    p = _superadmin() if who == "superadmin" else Principal(
        user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.PRINCIPAL)
    await routes.list_templates(principal=p, db=None)
    await routes.list_schedules(category=None, principal=p, db=None)
    assert seen["calls"] == [platform, platform]
