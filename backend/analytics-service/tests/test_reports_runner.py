"""The scheduled-reports runner.

Schedules were stored, `next_run_at` was set, and nothing ever read it — no
worker, no cron. Saving a schedule produced a row and a "Report scheduled"
toast, and the report was never generated or sent. These cover the half that
was missing, and in particular the two things easy to get wrong once it exists:
a run must never claim success it did not have, and a broken schedule must not
spin every tick.
"""

from __future__ import annotations

from types import SimpleNamespace

import os
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.security import decode_token  # noqa: E402

from app import aggregator  # noqa: E402
from app.models import ReportAuditLog, ReportJob, ScheduledReport  # noqa: E402
from app.reports import engine, runner  # noqa: E402
from app.settings import get_settings  # noqa: E402

# Sibling helpers. Imported through the package rather than as a bare
# top-level module: tests/ has an __init__.py, so pytest puts the service
# root on sys.path and not tests/ itself — the bare form fails collection.
from tests.test_reports_engine import _fake_count, _fake_get  # noqa: E402

NOW = datetime(2026, 8, 24, 9, 0, tzinfo=timezone.utc)
CREATOR = uuid.uuid4()
SCHOOL = uuid.uuid4()


class FakeSession:
    """Schedules, plus the creator's login and membership (runner.creator_refusal):
    by default an active platform admin who still holds the role."""

    def __init__(self, rows: list[ScheduledReport], *, active: bool = True,
                 superadmin: bool = True, member: bool = True, login: bool = True):
        self.rows = rows
        self.added: list[object] = []
        self.active, self.superadmin, self.member, self.login = active, superadmin, member, login
        self.member_params: dict | None = None

    async def execute(self, stmt, params=None):
        rows = self.rows
        sql = str(stmt)
        first = None
        if "FROM users" in sql:
            first = SimpleNamespace(is_active=self.active, is_superadmin=self.superadmin) if self.login else None
        elif "FROM memberships" in sql:
            self.member_params = params
            first = (1,) if self.member else None

        class Res:
            def scalars(self):
                return list(rows)

            def first(self):
                return first

        return Res()

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        return None

    @property
    def jobs(self):
        return [o for o in self.added if isinstance(o, ReportJob)]

    @property
    def audits(self):
        return [o for o in self.added if isinstance(o, ReportAuditLog)]


def _schedule(**kw) -> ScheduledReport:
    row = ScheduledReport(
        report_key=kw.pop("report_key", "platform.total_schools"),
        name=kw.pop("name", "Weekly tenants"),
        created_by=CREATOR, school_id=kw.pop("school_id", None),
        platform_scope=kw.pop("platform_scope", True),
        filters_json={}, frequency=kw.pop("frequency", "weekly"),
        recipients_json=kw.pop("recipients", ["ops@example.com"]),
        export_format="csv", next_run_at=kw.pop("next_run_at", NOW - timedelta(minutes=1)),
        status=kw.pop("status", "active"),
        created_by_role=kw.pop("created_by_role", "superadmin"),
        **kw,
    )
    row.id = uuid.uuid4()
    row.last_run_at = row.last_status = row.last_error = None
    return row


@pytest.fixture(autouse=True)
def _stub_services(monkeypatch):
    for mod in (engine, aggregator):
        monkeypatch.setattr(mod, "_get", _fake_get)
        monkeypatch.setattr(mod, "_count", _fake_count)
        # build_platform and the activity walk read strictly (a source that does
        # not answer is named, never zero), so the strict forms are stubbed too.
        monkeypatch.setattr(mod, "_get_strict", _fake_get)
    monkeypatch.setattr(aggregator, "_count_strict", _fake_count)


@pytest.fixture
def settings():
    return get_settings()


def _mail(monkeypatch, outcomes):
    """Stub delivery; `outcomes` is popped per recipient."""
    sent: list[str] = []

    async def fake(cfg, *, to, subject, body, attachments=()):
        sent.append(to)
        return outcomes.pop(0) if outcomes else True

    monkeypatch.setattr(runner, "send_email", fake)
    # SMTP only, whatever GRAPH_* the environment running the tests holds.
    monkeypatch.setattr(runner.graph_mail, "enabled", lambda: False)
    return sent


# ---- scheduling arithmetic ------------------------------------------------

def test_a_missed_window_is_skipped_not_replayed():
    """Advancing from the old next_run_at would make a service that was down for
    a month fire a month of catch-up reports at its recipients."""
    long_overdue = NOW - timedelta(days=90)
    nxt = runner.next_run_after("daily", now=NOW)
    assert nxt == NOW + timedelta(days=1)
    assert nxt > long_overdue + timedelta(days=2)


@pytest.mark.parametrize("freq,days", [("daily", 1), ("weekly", 7), ("monthly", 30)])
def test_frequency_maps_to_the_next_occurrence(freq, days):
    assert runner.next_run_after(freq, now=NOW) == NOW + timedelta(days=days)


def test_an_unknown_frequency_falls_back_to_weekly():
    assert runner.next_run_after("fortnightly", now=NOW) == NOW + timedelta(days=7)


# ---- authority ------------------------------------------------------------

def test_the_run_token_carries_the_creators_role_not_a_privileged_one(settings):
    row = _schedule(created_by_role="principal", school_id=SCHOOL, platform_scope=False)
    claims = decode_token(runner.mint_token(settings, row),
                          secret=settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
    assert claims["sub"] == str(CREATOR)
    assert claims["role"] == "principal"
    assert claims["sch"] == str(SCHOOL)


def test_a_platform_schedule_mints_a_token_with_no_school(settings):
    claims = decode_token(runner.mint_token(settings, _schedule()),
                          secret=settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
    assert "sch" not in claims and claims["role"] == "superadmin"


def test_the_run_token_expires(settings):
    claims = decode_token(runner.mint_token(settings, _schedule()),
                          secret=settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
    assert claims["exp"] > claims["iat"]
    minutes = (claims["exp"] - claims["iat"]) / 60
    assert minutes == settings.reports_scheduler_token_minutes


# ---- a run produces something real ---------------------------------------

async def test_a_run_generates_the_report_and_stores_a_downloadable_job(monkeypatch, settings):
    _mail(monkeypatch, [])
    db, row = FakeSession([]), _schedule()
    status = await runner.run_one(None, settings, db, row, now=NOW)
    assert status == "ok"
    job = db.jobs[0]
    assert job.report_key == "platform.total_schools" and job.status == "ready"
    assert job.file_name.endswith(".csv")
    assert "School" in job.file_content            # a real CSV header, not an empty file
    assert job.file_content.count("\n") > 1        # and real rows


async def test_a_run_is_written_to_the_report_audit_trail(monkeypatch, settings):
    _mail(monkeypatch, [])
    db, row = FakeSession([]), _schedule()
    await runner.run_one(None, settings, db, row, now=NOW)
    audit = db.audits[0]
    assert audit.action == "report.schedule_run"
    assert audit.metadata_["delivered"] == 1 and audit.metadata_["status"] == "ok"


# ---- honesty about delivery ----------------------------------------------

async def test_without_smtp_a_run_is_partial_never_ok(monkeypatch, settings):
    """The whole point of this module is to stop the product reporting things it
    did not do — a generated-but-unsent report is not a success."""
    _mail(monkeypatch, [False])
    db, row = FakeSession([]), _schedule()
    assert await runner.run_one(None, settings, db, row, now=NOW) == "partial"
    assert row.last_status == "partial"
    assert "not delivered" in row.last_error
    assert db.jobs, "the report should still be generated and stored"


async def test_partial_delivery_reports_how_many_got_it(monkeypatch, settings):
    _mail(monkeypatch, [True, False, True])
    db = FakeSession([])
    row = _schedule(recipients=["a@x.com", "b@x.com", "c@x.com"])
    assert await runner.run_one(None, settings, db, row, now=NOW) == "partial"
    assert "2 of 3" in row.last_error


async def test_a_schedule_with_no_recipients_is_partial(monkeypatch, settings):
    _mail(monkeypatch, [])
    db, row = FakeSession([]), _schedule(recipients=[])
    assert await runner.run_one(None, settings, db, row, now=NOW) == "partial"
    assert "No recipients" in row.last_error


async def test_every_recipient_gets_the_csv_attached(monkeypatch, settings):
    seen = {}

    async def fake(cfg, *, to, subject, body, attachments=()):
        seen[to] = attachments
        return True

    monkeypatch.setattr(runner, "send_email", fake)
    row = _schedule(recipients=["a@x.com", "b@x.com"])
    await runner.run_one(None, settings, FakeSession([]), row, now=NOW)
    assert set(seen) == {"a@x.com", "b@x.com"}
    for atts in seen.values():
        assert len(atts) == 1 and atts[0].filename.endswith(".csv")
        assert atts[0].mime_type == "text/csv" and "School" in atts[0].content


# ---- the tick loop --------------------------------------------------------

@asynccontextmanager
async def _session_of(db):
    yield db


async def test_tick_runs_due_schedules_and_advances_them(monkeypatch, settings):
    _mail(monkeypatch, [])
    row = _schedule()
    db = FakeSession([row])
    monkeypatch.setattr(runner, "tenant_session", lambda *a, **k: _session_of(db))
    assert await runner.tick(None, settings, None, now=NOW) == 1
    # On a week from its own time (due a minute ago), not from when the tick ran (BUG-186).
    assert row.next_run_at == NOW - timedelta(minutes=1) + timedelta(days=7)
    assert row.last_run_at == NOW and row.last_status == "ok"


async def test_a_failing_schedule_still_advances_so_it_cannot_spin(monkeypatch, settings):
    async def boom(*a, **k):
        raise RuntimeError("downstream exploded")

    monkeypatch.setattr(runner, "run_one", boom)
    row = _schedule()
    db = FakeSession([row])
    monkeypatch.setattr(runner, "tenant_session", lambda *a, **k: _session_of(db))
    await runner.tick(None, settings, None, now=NOW)
    assert row.last_status == "failed" and "exploded" in row.last_error
    assert row.next_run_at == NOW - timedelta(minutes=1) + timedelta(days=7), "a past next_run_at would re-fire every tick"
    assert row.next_run_at > NOW


async def test_a_schedule_for_a_report_no_longer_in_the_catalog_is_stopped(monkeypatch, settings):
    _mail(monkeypatch, [])
    row = _schedule(report_key="platform.deleted_report")
    db = FakeSession([row])
    monkeypatch.setattr(runner, "tenant_session", lambda *a, **k: _session_of(db))
    await runner.tick(None, settings, None, now=NOW)
    assert row.status == "invalid" and row.last_status == "failed"
    # stopped, so it is not rescheduled forever in the background
    assert row.next_run_at == NOW - timedelta(minutes=1)


async def test_one_bad_schedule_does_not_stop_the_others(monkeypatch, settings):
    _mail(monkeypatch, [])
    bad = _schedule(report_key="nope.gone", name="bad")
    good = _schedule(name="good")
    db = FakeSession([bad, good])
    monkeypatch.setattr(runner, "tenant_session", lambda *a, **k: _session_of(db))
    assert await runner.tick(None, settings, None, now=NOW) == 2
    assert good.last_status == "ok" and bad.last_status == "failed"


async def test_the_claim_query_selects_only_active_overdue_schedules():
    """FakeSession returns whatever it holds, so the WHERE clause above is never
    exercised by those tests. Check the statement itself instead."""
    from sqlalchemy.dialects import postgresql

    captured = {}

    class Capturing(FakeSession):
        async def execute(self, stmt):
            captured["sql"] = str(stmt.compile(dialect=postgresql.dialect()))
            return await super().execute(stmt)

    await runner.due_schedules(Capturing([]), now=NOW)
    sql = captured["sql"].lower()
    assert "scheduled_reports.status" in sql and "next_run_at <=" in sql
    assert "order by" in sql and "limit" in sql


# ---- Microsoft Graph ------------------------------------------------------
# The server sends mail through Graph (outbound SMTP ports are blocked there),
# and sign-in and enquiry mail already used it; scheduled reports were SMTP-only,
# so every one was generated and never delivered.

def _graph(monkeypatch, *, enabled=True, ok=True):
    calls: list[dict] = []

    def fake_send(to, subject, body, *, html=False, attachments=()):
        calls.append({"to": to, "subject": subject, "attachments": list(attachments)})
        return ok

    monkeypatch.setattr(runner.graph_mail, "enabled", lambda: enabled)
    monkeypatch.setattr(runner.graph_mail, "send", fake_send)
    return calls


async def test_reports_go_out_through_graph_with_the_file_attached(monkeypatch, settings):
    smtp = _mail(monkeypatch, [])
    graph = _graph(monkeypatch)
    db, row = FakeSession([]), _schedule(recipients=["head@school.in"])
    row.export_format = "excel"
    assert await runner.run_one(None, settings, db, row, now=NOW) == "ok"
    assert [c["to"] for c in graph] == ["head@school.in"] and smtp == []
    att = graph[0]["attachments"][0]
    assert att.filename.endswith(".xlsx") and isinstance(att.content, bytes) and att.content[:2] == b"PK"


async def test_a_failed_graph_send_falls_back_to_smtp(monkeypatch, settings):
    smtp = _mail(monkeypatch, [True])
    _graph(monkeypatch, ok=False)
    db, row = FakeSession([]), _schedule(recipients=["head@school.in"])
    assert await runner.run_one(None, settings, db, row, now=NOW) == "ok"
    assert smtp == ["head@school.in"]


async def test_with_graph_configured_a_failure_is_not_called_unconfigured(monkeypatch, settings):
    _mail(monkeypatch, [False])
    _graph(monkeypatch, ok=False)
    db, row = FakeSession([]), _schedule(recipients=["head@school.in"])
    assert await runner.run_one(None, settings, db, row, now=NOW) == "partial"
    assert "delivery failed" in row.last_error


def test_graph_attachments_are_base64_file_attachments():
    import base64

    from skolar_common import graph_mail
    from skolar_common.mailer import Attachment

    a = graph_mail._attachment(Attachment(filename="r.csv", content="a,b\n1,2\n"))
    assert a["@odata.type"] == "#microsoft.graph.fileAttachment"
    assert a["name"] == "r.csv" and a["contentType"] == "text/csv"
    assert base64.b64decode(a["contentBytes"]) == b"a,b\n1,2\n"
    b = graph_mail._attachment(Attachment(filename="r.pdf", content=b"%PDF-1", mime_type="application/pdf"))
    assert base64.b64decode(b["contentBytes"]) == b"%PDF-1"


def test_graph_send_puts_attachments_on_the_message(monkeypatch):
    import json

    from skolar_common import graph_mail
    from skolar_common.mailer import Attachment

    for k, v in {"GRAPH_TENANT_ID": "t", "GRAPH_CLIENT_ID": "c", "GRAPH_CLIENT_SECRET": "s",
                 "GRAPH_SENDER": "noreply@x.com"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(graph_mail, "_token_get", lambda: "tok")
    sent = {}

    class _Resp:
        status = 202

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_open(req, timeout=None):
        sent["body"] = json.loads(req.data)
        return _Resp()

    monkeypatch.setattr(graph_mail.urllib.request, "urlopen", fake_open)
    assert graph_mail.send("a@x.com", "S", "B", attachments=(Attachment(filename="r.csv", content="x"),))
    assert [a["name"] for a in sent["body"]["message"]["attachments"]] == ["r.csv"]
    # No attachments: no key, so plain mail is unchanged.
    assert graph_mail.send("a@x.com", "S", "B")
    assert "attachments" not in sent["body"]["message"]


# ---- the creator must still have the access the schedule was made with ------
# (security review: a removed principal kept receiving the school's reports, and
# a platform schedule minted a super-admin token for whoever once created it)

@pytest.mark.parametrize("session_kw, schedule_kw, reason", [
    ({"login": False}, {}, "no longer has an active login"),
    ({"active": False}, {}, "no longer has an active login"),
    ({"superadmin": False}, {}, "no longer a platform admin"),
    ({"superadmin": False, "member": False},
     {"school_id": SCHOOL, "platform_scope": False, "created_by_role": "principal"},
     "no longer holds that role"),
])
async def test_a_schedule_whose_creator_lost_access_is_paused_and_sends_nothing(
    monkeypatch, settings, session_kw, schedule_kw, reason,
):
    sent = _mail(monkeypatch, [])
    db, row = FakeSession([], **session_kw), _schedule(**schedule_kw)
    assert await runner.run_one(None, settings, db, row, now=NOW) == "failed"
    assert row.status == "paused" and reason in row.last_error
    assert db.jobs == [] and sent == []
    assert db.audits and db.audits[0].action == "report.schedule_paused"


async def test_a_school_schedule_checks_the_creators_current_role_in_that_school(monkeypatch, settings):
    _mail(monkeypatch, [])
    db = FakeSession([], superadmin=False, member=True)
    row = _schedule(school_id=SCHOOL, platform_scope=False, created_by_role="principal",
                    report_key="platform.total_schools")
    await runner.run_one(None, settings, db, row, now=NOW)
    assert db.member_params == {"u": CREATOR, "s": SCHOOL, "r": "principal"}
