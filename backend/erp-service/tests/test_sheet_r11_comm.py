"""Sheet round 11, Communication: BUG-156 (DLT ids), BUG-162 (newsletter bell and
reader), BUG-163 (an event's audience)."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ValidationError  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

import app.api.routes.holidays as holidays  # noqa: E402
import app.api.routes.newsletters as newsletters  # noqa: E402
from app import record_rules  # noqa: E402
from app.models import ModuleRecord  # noqa: E402
from app.school_clock import school_now  # noqa: E402

GOOD_DLT = "1207161234567890123"


# ---- BUG-156: a DLT Template Id is 19 digits ---------------------------------

@pytest.mark.parametrize("dlt", ["ABC123", "1207-1612-3456", "12071612345678901 ", "120716123456789012@", "", "123"])
def test_a_dlt_id_that_is_not_19_digits_is_refused(dlt):
    with pytest.raises(ValidationError):
        record_rules.check("cfg-sms-template", {"name": "R11 test", "dlt": dlt, "smsBody": "Hi"}, creating=True)


def test_a_19_digit_dlt_id_is_taken():
    record_rules.check("cfg-sms-template", {"name": "R11 test", "dlt": GOOD_DLT, "smsBody": "Hi"}, creating=True)
    assert record_rules.dlt_id_problem(f" {GOOD_DLT} ") is None


def test_an_old_template_is_not_refused_for_a_dlt_id_its_edit_leaves_alone():
    before = {"name": "Old", "dlt": "ABC", "smsBody": "Hi"}
    record_rules.check("cfg-sms-template", {**before, "smsBody": "Hello"}, creating=False, before=before)
    with pytest.raises(ValidationError):
        record_rules.check("cfg-sms-template", {**before, "dlt": "XYZ"}, creating=False, before=before)


# ---- BUG-163: who an event is for ---------------------------------------------

def test_event_audience_reads_the_forms_words():
    assert holidays.event_audience({"audience": "Students, Teachers & staff, Parents"}) == {"student", "staff", "parent"}
    assert holidays.event_audience({"audience": "Parents"}) == {"parent"}
    assert holidays.event_audience({"audience": ["Students"]}) == {"student"}
    # An event saved before the field existed is for everyone.
    assert holidays.event_audience({"title": "Sports day"}) is None
    assert holidays.event_audience({"audience": ""}) is None


def _p(role: Role, *perms: Permission) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=role, permissions=frozenset(perms))


def test_each_portal_sees_the_events_for_it():
    students_only = {"audience": "Students"}
    old = {"title": "Old event"}
    student, parent, teacher = _p(Role.STUDENT), _p(Role.PARENT), _p(Role.TEACHER)
    assert holidays.event_reaches(students_only, holidays.viewer_group(student))
    assert not holidays.event_reaches(students_only, holidays.viewer_group(parent))
    assert not holidays.event_reaches(students_only, holidays.viewer_group(teacher))
    assert holidays.event_reaches({"audience": "Teachers & staff"}, holidays.viewer_group(teacher))
    for who in (student, parent, teacher):
        assert holidays.event_reaches(old, holidays.viewer_group(who))
    # The office that schedules events sees all of them.
    assert holidays.viewer_group(_p(Role.PRINCIPAL)) is None
    # An employee lent office pages (ERP_MANAGE) still reads the staff calendar.
    assert holidays.viewer_group(_p(Role.STAFF, Permission.ERP_MANAGE)) == "staff"


def _row(module: str, data: dict) -> ModuleRecord:
    return ModuleRecord(id=uuid.uuid4(), school_id=uuid.uuid4(), module=module, data=data,
                        created_by=uuid.uuid4(), created_at=datetime.now(UTC))


def _bells(monkeypatch, mod, fn, row) -> list[dict]:
    sent: list[dict] = []

    async def members(db, school_id, role=None):
        return {"student": ["s1"], "parent": ["p1"], "teacher": ["t1"], "staff": ["st1"]}.get(role, []) if role else ["s1", "p1", "t1"]

    async def notify(db, **kw):
        sent.append(kw)

    monkeypatch.setattr(mod, "members_of_school", members)
    monkeypatch.setattr(mod, "notify_users", notify)
    asyncio.run(fn(object(), school_id=row.school_id, row=row, author_id="boss"))
    return sent


def test_a_new_event_rings_only_its_audience(monkeypatch):
    day = school_now().date().isoformat()
    sent = _bells(monkeypatch, holidays, holidays.announce_event,
                  _row("events", {"title": "R11 test fair", "date": day, "venue": "Hall", "audience": "Students, Parents"}))
    assert len(sent) == 1 and sorted(sent[0]["user_ids"]) == ["p1", "s1"]
    assert sent[0]["kind"] == "event" and sent[0]["title"] == "Event: R11 test fair"


def test_an_event_without_an_audience_or_in_the_past_rings_nobody(monkeypatch):
    past = (school_now().date() - timedelta(days=2)).isoformat()
    assert _bells(monkeypatch, holidays, holidays.announce_event, _row("events", {"title": "Old", "date": past})) == []
    assert _bells(monkeypatch, holidays, holidays.announce_event,
                  _row("events", {"title": "Gone", "date": past, "audience": "Students"})) == []
    assert _bells(monkeypatch, holidays, holidays.announce_event,
                  _row("gallery", {"title": "Not an event", "audience": "Students"})) == []


# ---- BUG-162: a newsletter rings everyone's bell ---------------------------------

def test_a_published_newsletter_rings_the_whole_school(monkeypatch):
    sent = _bells(monkeypatch, newsletters, newsletters.announce_newsletter,
                  _row("comm-newsletter", {"title": "R11 test issue", "publishDate": "2026-11-28", "body": "News", "enabled": True}))
    assert len(sent) == 1
    assert sent[0]["user_ids"] == ["s1", "p1", "t1"] and sent[0]["kind"] == "newsletter"
    assert sent[0]["title"] == "School newsletter: R11 test issue" and sent[0]["exclude"] == "boss"


def test_a_disabled_newsletter_rings_nobody(monkeypatch):
    assert _bells(monkeypatch, newsletters, newsletters.announce_newsletter,
                  _row("comm-newsletter", {"title": "Draft", "body": "x", "enabled": False})) == []


def test_the_reader_list_is_enabled_issues_newest_first(monkeypatch):
    rows = [
        _row("comm-newsletter", {"title": "Older", "publishDate": "2026-10-01", "body": "a", "enabled": True}),
        _row("comm-newsletter", {"title": "Hidden", "publishDate": "2026-11-20", "body": "b", "enabled": False}),
        _row("comm-newsletter", {"title": "Newer", "publishDate": "2026-11-01", "body": "c"}),
    ]

    class Result:
        def scalars(self):
            return rows

    class DB:
        async def execute(self, _stmt):
            return Result()

    monkeypatch.setattr(newsletters, "active_school_id", lambda p: "school")
    out = asyncio.run(newsletters.list_newsletters(_p(Role.PARENT), DB()))
    assert [n.title for n in out] == ["Newer", "Older"]
