"""Security regression: the event consumer files an event only under its student's own school.

The consumer runs as the platform role and wrote whatever the bus said. An
event naming School B's student under School A's id (from any publisher on the
broker) made a profile and history for that child inside School A, or folded
School A's marks into School B's profile.
"""
from __future__ import annotations

import contextlib
import uuid
from types import SimpleNamespace

import pytest
from app import store
from skolar_common.events import EventEnvelope, EventType

SCHOOL_A, SCHOOL_B = str(uuid.uuid4()), str(uuid.uuid4())
PUPIL_A, PUPIL_B = str(uuid.uuid4()), str(uuid.uuid4())
ENROLLED = {(PUPIL_A, SCHOOL_A), (PUPIL_B, SCHOOL_B)}


class _Session:
    def __init__(self, profiles=None):
        self.profiles = dict(profiles or {})
        self.added: list = []
        self.logged: list = []

    def execute(self, stmt, params=None):
        if stmt is store._STUDENT_OF_SCHOOL:
            pair = (str(params["st"]), str(params["sc"]))
            return SimpleNamespace(first=lambda: (1,) if pair in ENROLLED else None)
        self.logged.append(stmt)
        return SimpleNamespace(first=lambda: None)

    def get(self, _model, key):
        return self.profiles.get(str(key))

    def add(self, obj):
        self.added.append(obj)


@pytest.fixture
def session(monkeypatch):
    holder = {"s": _Session()}

    @contextlib.contextmanager
    def fake_scoped(school_id=None, *, bypass=False):
        assert bypass
        yield holder["s"]

    monkeypatch.setattr(store, "_scoped", fake_scoped)
    return holder


def _event(student, school):
    return EventEnvelope(type=EventType.ATTENDANCE_MARKED, school_id=school, student_id=student,
                         payload={"date": "2026-08-13", "status": "present"})


def test_another_schools_student_gets_no_profile_here(session) -> None:
    store.apply_event(_event(PUPIL_B, SCHOOL_A))
    assert session["s"].added == []


def test_another_schools_student_gets_no_history_here(session) -> None:
    store.record_event(_event(PUPIL_B, SCHOOL_A))
    assert session["s"].logged == []


def test_a_profile_from_another_school_is_not_folded_into(session) -> None:
    prof = SimpleNamespace(school_id=SCHOOL_B, attendance={}, event_count=0)
    session["s"] = _Session(profiles={PUPIL_A: prof})
    store.apply_event(_event(PUPIL_A, SCHOOL_A))
    assert prof.attendance == {} and prof.event_count == 0


def test_a_malformed_id_is_dropped_without_a_query(session) -> None:
    store.apply_event(_event("not-a-uuid", SCHOOL_A))
    store.record_event(_event("not-a-uuid", SCHOOL_A))
    assert session["s"].added == [] and session["s"].logged == []


def test_the_schools_own_student_is_folded_and_recorded(session) -> None:
    store.apply_event(_event(PUPIL_A, SCHOOL_A))
    (prof,) = session["s"].added
    assert str(prof.school_id) == SCHOOL_A and prof.attendance == {"2026-08-13": "present"}
    store.record_event(_event(PUPIL_A, SCHOOL_A))
    assert len(session["s"].logged) == 1


def test_an_event_about_no_student_is_still_recorded(session) -> None:
    store.record_event(EventEnvelope(type=EventType.ATTENDANCE_MARKED, school_id=SCHOOL_A))
    assert len(session["s"].logged) == 1
