"""Attendance module tests — schema validation + route logic against a stub session.

No database, no network: every route is called directly with a fake AsyncSession
that returns canned results, so the arithmetic and row-mapping are what's under
test, not Postgres.

Runs two ways:
    ../../.venv-local/bin/python -m pytest tests/test_attendance.py   # if pytest is installed
    ../../.venv-local/bin/python tests/test_attendance.py             # standalone, no deps

The standalone runner exists because pytest is not in requirements.txt and is not
installed in .venv-local today; the file is still a normal pytest module so it is
collected by `testpaths = tests` once pytest is available.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date, timedelta
from pathlib import Path

# The service imports skolar_common from libs/py-common, which is not installed
# into the venv — put it (and the service root, for `app`) on the path so this
# file runs without a preset PYTHONPATH.
_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))                          # erp-service/  -> app
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))   # ERP_SMS/libs/py-common

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

try:  # noqa: E402
    import pytest
except ModuleNotFoundError:  # standalone mode — supply just the bit tests use
    class _PytestShim:
        class raises:
            def __init__(self, exc):
                self.exc = exc

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                if exc_type is None:
                    raise AssertionError(f"expected {self.exc.__name__}, nothing raised")
                return issubclass(exc_type, self.exc)

    pytest = _PytestShim()  # type: ignore[assignment]

from pydantic import ValidationError  # noqa: E402

import app.api.routes.attendance as att  # noqa: E402
from app.models import AttendanceRecord  # noqa: E402
from app.schemas import AttendanceBulk, AttendanceMark  # noqa: E402
# The domain's own 422, distinct from pydantic's schema-level one imported above.
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.exceptions import ValidationError as AppValidationError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402


SCHOOL = str(uuid.uuid4())
USER = str(uuid.uuid4())


# --------------------------------------------------------------------------
# Stub session. Mirrors only the SQLAlchemy result surface these routes touch:
# .all() for grouped counts, .scalar() for a single max(), .scalars() for rows,
# .scalar_one_or_none() for the student lookup.
# --------------------------------------------------------------------------
class _Result:
    def __init__(self, rows=(), scalar=None, one=None):
        self._rows = list(rows)
        self._scalar = scalar
        self._one = one

    def all(self):
        return self._rows

    def scalars(self):
        return iter(self._rows)

    def scalar(self):
        return self._scalar

    def scalar_one_or_none(self):
        return self._one

    def first(self):
        """The single-row accessor teacher_scope's staff lookup uses."""
        return self._rows[0] if self._rows else None

    def __iter__(self):
        """A real Result is iterable; teacher_scope walks one directly."""
        return iter(self._rows)


class FakeDB:
    """Returns queued results in call order; records what it was asked to do."""

    def __init__(self, *results):
        self._queue = list(results)
        self.executed = []
        self.commits = 0

    async def execute(self, stmt, *a, **k):
        self.executed.append(stmt)
        return self._queue.pop(0) if self._queue else _Result()

    async def commit(self):
        self.commits += 1


def _principal(user_id=USER, school_id=SCHOOL):
    """An unscoped caller — no TEACHER role, so teacher_scope leaves them alone."""
    return Principal(user_id=user_id, school_id=school_id)


def _teacher(user_id=USER, school_id=SCHOOL):
    """A caller the section scoping actually applies to."""
    return Principal(user_id=user_id, school_id=school_id, role=Role.TEACHER)


class _Row:
    """A bare row stand-in for the raw-SQL reads teacher_scope makes."""

    def __init__(self, **cols):
        self.__dict__.update(cols)


def _rec(status="present", d=None, section_id=None, person_type="student"):
    return AttendanceRecord(
        id=uuid.uuid4(),
        school_id=uuid.UUID(SCHOOL),
        person_type=person_type,
        person_id=uuid.uuid4(),
        date=d or date(2026, 8, 13),
        status=status,
        section_id=section_id,
    )


# --------------------------------------------------------------------------
# Schema validation
# --------------------------------------------------------------------------
def test_mark_accepts_the_three_valid_statuses():
    for s in ("present", "absent", "late"):
        m = AttendanceMark(person_type="student", person_id="p1", date=date(2026, 8, 13), status=s)
        assert m.status == s


def test_mark_rejects_unknown_status():
    with pytest.raises(ValidationError):
        AttendanceMark(person_type="student", person_id="p1", date=date(2026, 8, 13), status="holiday")


def test_mark_rejects_unknown_person_type():
    with pytest.raises(ValidationError):
        AttendanceMark(person_type="parent", person_id="p1", date=date(2026, 8, 13), status="present")


def test_mark_accepts_staff_and_defaults_section_to_none():
    m = AttendanceMark(person_type="staff", person_id="p1", date=date(2026, 8, 13), status="late")
    assert m.person_type == "staff"
    assert m.section_id is None


def test_bulk_accepts_empty_records():
    assert AttendanceBulk(records=[]).records == []


# --------------------------------------------------------------------------
# summary() — the percentage arithmetic is the part worth pinning down
# --------------------------------------------------------------------------
async def test_summary_counts_and_percentage():
    db = FakeDB(_Result(rows=[("present", 8), ("absent", 1), ("late", 1)]))
    out = await att.summary(date=date(2026, 8, 13), person_type="student", _=_principal(), db=db)
    assert (out.present, out.absent, out.late) == (8, 1, 1)
    assert out.total == 10
    assert out.present_pct == 80.0


async def test_summary_rounds_to_one_decimal():
    db = FakeDB(_Result(rows=[("present", 1), ("absent", 2)]))
    out = await att.summary(date=date(2026, 8, 13), person_type="student", _=_principal(), db=db)
    assert out.present_pct == 33.3  # 1/3 -> 33.333... rounded to 1dp


async def test_summary_with_no_records_does_not_divide_by_zero():
    db = FakeDB(_Result(rows=[]))
    out = await att.summary(date=date(2026, 8, 13), person_type="student", _=_principal(), db=db)
    assert out.total == 0
    assert out.present_pct == 0.0


async def test_summary_late_is_excluded_from_present_pct():
    """A late student counts toward total but not toward present — 1/2, not 2/2."""
    db = FakeDB(_Result(rows=[("present", 1), ("late", 1)]))
    out = await att.summary(date=date(2026, 8, 13), person_type="staff", _=_principal(), db=db)
    assert out.total == 2
    assert out.present_pct == 50.0


# --------------------------------------------------------------------------
# latest-date
# --------------------------------------------------------------------------
async def test_latest_date_returns_none_when_nothing_marked():
    db = FakeDB(_Result(scalar=None))
    assert await att.latest_date(person_type="student", _=_principal(), db=db) == {"date": None}


async def test_latest_date_returns_iso_string():
    db = FakeDB(_Result(scalar=date(2026, 8, 13)))
    assert await att.latest_date(person_type="student", _=_principal(), db=db) == {"date": "2026-08-13"}


# --------------------------------------------------------------------------
# range + by-date listing — row mapping and UUID stringification
# --------------------------------------------------------------------------
async def test_range_maps_rows_and_stringifies_ids():
    section = uuid.uuid4()
    rows = [_rec(status="present", section_id=section), _rec(status="absent")]
    out = await att.list_range(
        start=date(2026, 8, 1), end=date(2026, 8, 13), person_type="student",
        principal=_principal(), db=FakeDB(_Result(rows=rows)),
    )
    assert len(out) == 2
    assert isinstance(out[0].id, str) and isinstance(out[0].person_id, str)
    assert out[0].section_id == str(section)
    assert out[1].section_id is None  # nullable FK stays None, not "None"


async def test_range_returns_empty_list_when_no_rows():
    out = await att.list_range(
        start=date(2026, 8, 1), end=date(2026, 8, 13), person_type="student",
        principal=_principal(), db=FakeDB(_Result(rows=[])),
    )
    assert out == []


async def test_list_records_maps_rows_for_a_single_date():
    out = await att.list_records(
        date=date(2026, 8, 13), person_type="staff", section_id=None, limit=500,
        principal=_principal(), db=FakeDB(_Result(rows=[_rec(person_type="staff")])),
    )
    assert len(out) == 1
    assert out[0].date == date(2026, 8, 13)


# --------------------------------------------------------------------------
# /mine — self-service, must never leak another student's rows
# --------------------------------------------------------------------------
async def test_mine_returns_empty_for_anonymous_principal():
    out = await att.my_attendance(principal=Principal(user_id=None), db=FakeDB())
    assert out == []


async def test_mine_returns_empty_when_login_maps_to_no_student():
    """A logged-in user with no linked Student row gets [] rather than everyone's."""
    db = FakeDB(_Result(one=None))
    assert await att.my_attendance(principal=_principal(), db=db) == []


async def test_mine_maps_records_to_date_and_status():
    class _Student:
        id = uuid.uuid4()

    db = FakeDB(
        _Result(one=_Student()),
        _Result(rows=[_rec(status="present", d=date(2026, 8, 13)),
                      _rec(status="absent", d=date(2026, 8, 12))]),
    )
    out = await att.my_attendance(principal=_principal(), db=db)
    assert out == [
        {"date": "2026-08-13", "status": "present"},
        {"date": "2026-08-12", "status": "absent"},
    ]


# --------------------------------------------------------------------------
# bulk marking
# --------------------------------------------------------------------------
async def test_bulk_with_no_records_short_circuits_without_touching_db():
    db = FakeDB()
    out = await att.mark_bulk(body=AttendanceBulk(records=[]), principal=_principal(), db=db)
    assert out.message == "No records"
    assert db.executed == [] and db.commits == 0


class _OnRoll:
    """One row of the students lookup `_assert_people_exist` runs."""

    def __init__(self, sid, section_id=None):
        self.id = sid
        self.section_id = section_id


def _roll(*marks):
    """A result standing in for "every one of these pupils is on the roll"."""
    return _Result(rows=[_OnRoll(m.person_id, m.section_id) for m in marks])


async def test_bulk_marks_and_commits(monkeypatch):
    seen = {}
    monkeypatch.setattr(att, "_emit_attendance", lambda rows, s, a: seen.update(n=len(rows)))
    marks = [
        AttendanceMark(person_type="student", person_id=str(uuid.uuid4()),
                       date=date(2026, 8, 13), status="present"),
        AttendanceMark(person_type="student", person_id=str(uuid.uuid4()),
                       date=date(2026, 8, 13), status="absent"),
    ]
    db = FakeDB(_roll(*marks))
    out = await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_principal(), db=db)
    assert out.message == "Marked 2 records"
    assert db.commits == 1
    assert seen.get("n") == 2  # one event per student row


async def test_bulk_survives_a_failing_event_bus(monkeypatch):
    """Publishing is best-effort — a broken bus must not fail the marking call."""
    def _boom(*a, **k):
        raise RuntimeError("bus down")

    monkeypatch.setattr(att, "_emit_attendance", _boom)
    marks = [AttendanceMark(person_type="student", person_id=str(uuid.uuid4()),
                            date=date(2026, 8, 13), status="present")]
    db = FakeDB(_roll(*marks))
    out = await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_principal(), db=db)
    assert out.message == "Marked 1 records"
    assert db.commits == 1


async def test_a_sunday_register_is_accepted(monkeypatch):
    """A compensatory Sunday or special class is a real school day: the register
    takes it (the parent's view shows an unmarked Sunday as no school day)."""
    monkeypatch.setattr(att, "_emit_attendance", lambda rows, s, a: None)
    sunday = date(2026, 11, 1)
    assert sunday.weekday() == 6
    marks = [AttendanceMark(person_type="student", person_id=str(uuid.uuid4()), date=sunday, status="present")]
    db = FakeDB(_roll(*marks))
    out = await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_principal(), db=db)
    assert out.message == "Marked 1 records"
    assert db.commits == 1


# --------------------------------------------------------------------------
# The guards added after the staff-portal run. Each one is a call the API used
# to answer 201 to, with the row written.
# --------------------------------------------------------------------------
async def test_bulk_refuses_a_future_date():
    """A register records what happened. 25 December was accepted, silently."""
    marks = [AttendanceMark(person_type="student", person_id=str(uuid.uuid4()),
                            date=date.today() + timedelta(days=30), status="present")]
    with pytest.raises(AppValidationError):
        await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_principal(),
                            db=FakeDB(_roll(*marks)))


async def test_bulk_refuses_a_student_who_does_not_exist():
    """person_id has no FK, so an invented uuid used to be stored as written."""
    marks = [AttendanceMark(person_type="student", person_id=str(uuid.uuid4()),
                            date=date(2026, 8, 13), status="present")]
    # Empty roll: the id matches nobody.
    with pytest.raises(AppValidationError):
        await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_principal(),
                            db=FakeDB(_Result(rows=[])))


async def test_bulk_refuses_a_student_marked_under_the_wrong_class():
    """Their real section is not the one the register was filed under."""
    pupil, filed_under = str(uuid.uuid4()), str(uuid.uuid4())
    marks = [AttendanceMark(person_type="student", person_id=pupil, section_id=filed_under,
                            date=date(2026, 8, 13), status="present")]
    on_roll = _Result(rows=[_OnRoll(pupil, uuid.uuid4())])  # a different section
    with pytest.raises(AppValidationError):
        await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_principal(),
                            db=FakeDB(on_roll))


async def test_bulk_refuses_a_section_the_teacher_does_not_teach():
    """The dropdown never offered QA-C; a direct POST for it returned 201."""
    theirs, not_theirs = uuid.uuid4(), str(uuid.uuid4())
    marks = [AttendanceMark(person_type="student", person_id=str(uuid.uuid4()),
                            section_id=not_theirs, date=date(2026, 8, 13), status="present")]
    # The teacher's scope read answers with one section, and it is not that one.
    db = FakeDB(_Result(rows=[_Row(id=uuid.uuid4())]), _Result(rows=[_Row(section_id=theirs)]))
    with pytest.raises(ForbiddenError):
        await att.mark_bulk(body=AttendanceBulk(records=marks),
                            principal=_teacher(), db=db)


async def test_bulk_refuses_a_teacher_marking_a_pupil_posted_without_a_section():
    """Leaving section_id out skipped the scope check: the pupil's real section decides."""
    theirs, pupils_section = uuid.uuid4(), uuid.uuid4()
    pupil = str(uuid.uuid4())
    marks = [AttendanceMark(person_type="student", person_id=pupil, date=date(2026, 8, 13), status="absent")]
    db = FakeDB(_Result(rows=[_OnRoll(pupil, pupils_section)]),           # the roll
                _Result(rows=[_Row(id=uuid.uuid4())]),                    # the teacher's staff row
                _Result(rows=[_Row(section_id=theirs)]))                  # the sections they teach
    with pytest.raises(ForbiddenError):
        await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_teacher(), db=db)
    assert db.commits == 0


async def test_a_teacher_may_mark_their_own_pupil_posted_without_a_section(monkeypatch):
    monkeypatch.setattr(att, "_emit_attendance", lambda *a: None)
    theirs = uuid.uuid4()
    pupil = str(uuid.uuid4())
    marks = [AttendanceMark(person_type="student", person_id=pupil, date=date(2026, 8, 13), status="present")]
    db = FakeDB(_Result(rows=[_OnRoll(pupil, theirs)]), _Result(rows=[_Row(id=uuid.uuid4())]),
                _Result(rows=[_Row(section_id=theirs)]),
                # ...and they are its class teacher, whose register this is (Teacher TEST 2 BUG-003).
                _Result(rows=[_Row(id=uuid.uuid4())]), _Result(rows=[_Row(id=theirs)]))
    out = await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_teacher(), db=db)
    assert out.message == "Marked 1 records"


async def test_a_principal_is_not_narrowed_to_any_section():
    """Scoping applies to the teacher role only — a principal runs the school."""
    marks = [AttendanceMark(person_type="student", person_id=str(uuid.uuid4()),
                            section_id=str(uuid.uuid4()),
                            date=date(2026, 8, 13), status="present")]
    db = FakeDB(_roll(*marks))
    out = await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_principal(), db=db)
    assert out.message == "Marked 1 records"


# --------------------------------------------------------------------------
# Absence alerts: a mark that newly becomes Absent reaches the audience the
# school's active Absent rule names (Attendance > Notifications), in the bell
# feed the parent and student portals read, and is written to the log.
# --------------------------------------------------------------------------
class _AlertDB(FakeDB):
    """FakeDB plus the SAVEPOINT the communication-log write opens."""

    def begin_nested(self):
        class _Tx:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *exc):
                return False
        return _Tx()


class _Rule:
    def __init__(self, **data):
        self.data = data


class _Pupil:
    def __init__(self, sid, user_id=None):
        self.id = sid
        self.first_name, self.last_name, self.user_id = "QA Student", "One", user_id


def _alerts(monkeypatch, guardians):
    sent = []

    async def fake_notify(db, **k):
        sent.append(k)
        return len(set(k["user_ids"]))

    async def fake_guardians(db, sid):
        return list(guardians)

    monkeypatch.setattr(att, "notify_users", fake_notify)
    monkeypatch.setattr(att, "guardians_of_student", fake_guardians)
    return sent


async def test_an_absence_alerts_the_parents_with_the_rules_template(monkeypatch):
    parent = str(uuid.uuid4())
    sent = _alerts(monkeypatch, [parent])
    pupil = uuid.uuid4()
    rule = _Rule(event="Absent", status="Active", audience="Parents", channel="App Push",
                 message="QA: {name} was absent on {date}.")
    db = _AlertDB(_Result(rows=[rule]), _Result(rows=[_Pupil(pupil)]))
    rows = [{"person_type": "student", "person_id": str(pupil), "date": date(2026, 10, 24), "status": "absent"}]
    n = await att._notify_absences(db, SCHOOL, rows, USER, set())
    assert n == 1
    assert sent[0]["user_ids"] == [parent] and sent[0]["kind"] == "attendance"
    assert sent[0]["title"] == "Absent: QA Student One (2026-10-24)"
    assert sent[0]["body"] == "QA: QA Student One was absent on 2026-10-24."
    log_row = db.executed[-1]
    assert "outbound_messages" in str(log_row)


async def test_an_absence_alerts_the_students_own_login(monkeypatch):
    sent = _alerts(monkeypatch, [str(uuid.uuid4())])
    pupil, login = uuid.uuid4(), uuid.uuid4()
    rule = _Rule(event="Absent", status="Active", audience="Students", channel="App Push",
                 message="You were marked absent on {date}.")
    labels = []
    real_log = att._log_absence_alert

    async def spy_log(db, school_id, **k):
        labels.append(k["label"])
        return await real_log(db, school_id, **k)

    monkeypatch.setattr(att, "_log_absence_alert", spy_log)
    db = _AlertDB(_Result(rows=[rule]), _Result(rows=[_Pupil(pupil, login)]))
    rows = [{"person_type": "student", "person_id": str(pupil), "date": date(2026, 10, 24), "status": "absent"}]
    assert await att._notify_absences(db, SCHOOL, rows, USER, set()) == 1
    assert sent[0]["user_ids"] == [str(login)]  # the student, not the parent
    assert sent[0]["title"] == "Absent: QA Student One (2026-10-24)"
    assert labels == ["Students of QA Student One"]


async def test_no_alert_without_an_active_absent_rule_or_for_a_mark_already_absent(monkeypatch):
    sent = _alerts(monkeypatch, [str(uuid.uuid4())])
    pupil = uuid.uuid4()
    rows = [{"person_type": "student", "person_id": str(pupil), "date": date(2026, 10, 24), "status": "absent"}]
    paused = _Rule(event="Absent", status="Paused", audience="Parents")
    assert await att._notify_absences(_AlertDB(_Result(rows=[paused])), SCHOOL, rows, USER, set()) == 0
    active = _Rule(event="Absent", status="Active", audience="Parents")
    assert await att._notify_absences(_AlertDB(_Result(rows=[active])), SCHOOL, rows, USER,
                                      {(str(pupil), "2026-10-24")}) == 0
    assert sent == []


# --------------------------------------------------------------------------
# Standalone runner — used when pytest is absent. Provides the two pytest
# features these tests rely on (raises + monkeypatch.setattr) and runs async
# tests through asyncio.run.
# --------------------------------------------------------------------------
def _run_standalone() -> int:
    class _MonkeyPatch:
        def __init__(self):
            self._undo = []

        def setattr(self, obj, name, value):
            self._undo.append((obj, name, getattr(obj, name)))
            setattr(obj, name, value)

        def undo(self):
            for obj, name, old in reversed(self._undo):
                setattr(obj, name, old)

    tests = [(n, f) for n, f in sorted(globals().items())
             if n.startswith("test_") and callable(f)]
    passed, failures = 0, []
    for name, fn in tests:
        mp = _MonkeyPatch()
        try:
            kwargs = {"monkeypatch": mp} if "monkeypatch" in fn.__code__.co_varnames else {}
            result = fn(**kwargs)
            if asyncio.iscoroutine(result):
                asyncio.run(result)
            passed += 1
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failures.append((name, exc))
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
        finally:
            mp.undo()

    print(f"\n{passed}/{len(tests)} passed")
    if failures:
        print("\nFailures:")
        for name, exc in failures:
            print(f"  {name}: {type(exc).__name__}: {exc}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(_run_standalone())
