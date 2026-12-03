"""Skolar Maths 10 progress — the record the app keeps, who may write and read it,
and what staff see of it.

The client is the app's js/tools/sync.js: it sends its whole progress record
with the version it was based on (If-Match) and merges itself when told 412.
These pin the server's half: the size cap, the shape it checks, If-Match, the
digest staff read, and that the student is always the token's.
"""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from dataclasses import dataclass
from datetime import date

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import maths10  # noqa: E402
from app.schemas import MATHS10_MAX_BYTES, Maths10Put  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.exceptions import ValidationError as AppValidationError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Principal, Role  # noqa: E402

T0 = 1_763_600_000_000  # ms; 20 Nov 2025


def _summary(**over) -> dict:
    s = {
        "sv": 3,
        "m": 46,
        "mastered": 2,
        "lessons": 9,
        "solved": 5,
        "questions": 31,
        "started": True,
        "next": "formula",
        "test": {"score": 7, "total": 10, "at": T0},
        "at": T0 + 5,
        "ls": [
            {
                "id": "recap",
                "t": "Class 9 algebra you will need",
                "min": 20,
                "p": 0.91,
                "seen": T0,
                "op": T0,
                "next": 0,
                "rd": 4,
                "rn": 4,
                "sol": 6,
                "pn": 6,
                "cp": 5,
                "mk": {"u": T0 - 1, "p": T0},
            },
            {
                "id": "formula",
                "t": "The quadratic formula",
                "min": 30,
                "p": 0.1,
                "seen": 0,
                "op": 0,
                "next": 0,
                "rd": 0,
                "rn": 5,
                "sol": 0,
                "pn": 8,
                "cp": 5,
                "mk": {},
            },
        ],
        "mis": [{"tag": "sign", "name": "Sign slip moving a term", "n": 3, "fix": "recap"}],
    }
    s.update(over)
    return s


def _state(**over) -> dict:
    s = {
        "v": 1,
        "updatedAt": T0 + 10,
        "last": "ch04",
        "chapters": {"ch04": {"lessons": {"recap": {"p": 0.91}}, "items": {}, "miscon": {}}},
        "summary": {"ch04": _summary(), "ch01": {"sv": 3, "m": 0, "started": False}},
        "profile": {"name": "Asha", "exam": "", "goal": 5},
        "days": {
            "2026-11-02": {"ms": 6 * 60_000, "q": 1, "first": 1},  # 6 minutes: a study day
            "2026-11-03": {"ms": 60_000, "q": 3, "first": 2},  # 3 questions: a study day
            "2026-11-04": {"ms": 60_000, "q": 1, "first": 1},  # neither
            "2026-09-01": {"ms": 900_000, "q": 9, "first": 9},
        },
        "session": {
            "start": T0,
            "last": T0 + 99,
            "ms": 1,
            "q": 0,
            "first": 0,
            "items": {},
            "marks": [],
            "fixed": [],
            "closed": 0,
        },
        "warmup": None,
        "quiz": {
            "2026-10-26": {"ids": ["ch04:a"] * 10, "score": 8, "doneAt": T0},
            "2026-11-02": {"ids": ["ch04:a"], "doneAt": 0},
            "2026-08-03": {"ids": ["ch04:a"] * 10, "score": 4, "doneAt": T0},
        },
        "toolsNew": {"anything": "a newer app keeps here"},
    }
    s.update(over)
    return s


def _put(state: dict | None = None, **over) -> dict:
    return {"app_version": "web", "state": state if state is not None else _state(), **over}


class _Req:
    """Enough of a Request for read_body."""

    def __init__(self, body: bytes, headers: dict | None = None):
        self._body, self.headers = body, headers or {}

    async def body(self) -> bytes:
        return self._body


def _read(obj, headers=None):
    raw = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
    return asyncio.run(maths10.read_body(_Req(raw, headers)))


# ---------------------------------------------------------------- If-Match
@pytest.mark.parametrize(
    "value,want",
    [
        ('"3"', 3),
        ('W/"12"', 12),
        ("7", 7),
        ('"0"', 0),
        (None, None),
        ("", None),
        ("*", None),
        ('"abc"', None),
        ('"-1"', None),
    ],
)
def test_if_match_names_a_version(value, want):
    assert maths10.parse_if_match(value) == want


# ---------------------------------------------------------------- the body
def test_a_whole_record_is_accepted_and_kept_exactly_as_sent():
    put, state = _read(_put())
    assert put.app_version == "web" and state == _state()
    assert state["toolsNew"] == {"anything": "a newer app keeps here"}  # unknown keys survive


def test_old_progress_without_the_newer_keys_is_accepted():
    put, state = _read(
        _put({"v": 1, "updatedAt": 5, "chapters": {"ch10": {"lessons": {}}}, "summary": {}})
    )
    assert state["chapters"] == {"ch10": {"lessons": {}}}


def test_the_cap_is_a_clear_413_before_anything_is_parsed():
    with pytest.raises(maths10.PayloadTooLarge) as err:
        _read(b"x", {"content-length": str(MATHS10_MAX_BYTES + 1)})
    assert err.value.status_code == 413 and "KB" in err.value.message
    big = _put(_state(profile={"name": "x" * MATHS10_MAX_BYTES}))
    with pytest.raises(maths10.PayloadTooLarge):
        _read(big)


@pytest.mark.parametrize(
    "state",
    [
        {"v": 2, "chapters": {}},  # a version this server does not know
        {"chapters": {}},  # not a progress record at all
        {"v": 1, "chapters": {"ch15": {}}},  # no chapter 15
        {"v": 1, "chapters": {"ch04": "x"}},
        {"v": 1, "chapters": {}, "summary": {"../etc": {}}},
        {"v": 1, "chapters": {}, "days": {"yesterday": {}}},
        {"v": 1, "chapters": {}, "quiz": {"2026-11-02x": {}}},
        {"v": 1, "chapters": {}, "updatedAt": -1},
    ],
)
def test_a_malformed_record_is_refused_by_name(state):
    with pytest.raises(AppValidationError) as err:
        _read(_put(state))
    assert err.value.status_code == 422 and err.value.message


def test_not_json_is_refused():
    with pytest.raises(AppValidationError):
        _read(b"{nope")
    with pytest.raises(ValidationError):
        Maths10Put.model_validate({"app_version": "web"})


# ---------------------------------------------------------------- the digest
def test_the_digest_is_what_the_app_summarised():
    d = maths10.digest(_state())
    assert list(d["chapters"]) == ["ch04"]  # ch01 is not started
    assert d["chapters"]["ch04"] == {
        "m": 46,
        "mastered": 2,
        "lessons": 9,
        "solved": 5,
        "questions": 31,
        "test": [7, 10],
    }
    recap, formula = d["lessons"]["ch04"]
    assert (recap["id"], recap["m"], recap["u"], recap["p"], recap["r"]) == (
        "recap",
        90,
        True,
        True,
        False,
    )
    assert formula["m"] == 0 and not formula["u"]
    assert d["mistakes"] == [{"ch": "ch04", "name": "Sign slip moving a term", "n": 3}]
    assert d["study_days"] == ["2026-09-01", "2026-11-02", "2026-11-03"]
    # Only finished quizzes, with the number of questions it had.
    assert d["quizzes"] == [
        {"week": "2026-08-03", "score": 4, "total": 10},
        {"week": "2026-10-26", "score": 8, "total": 10},
    ]
    assert d["last_active"] == T0 + 99  # the session's last activity
    assert "state" not in d and "profile" not in d  # nothing of the raw record


def test_the_digest_never_trusts_the_record():
    junk = _state(
        summary={
            "ch04": _summary(
                m=1e9,
                mastered="lots",
                ls=[{"p": "x", "id": 5, "mk": "y"}, "row"],
                mis=[{"name": "<b>" * 100, "n": -4}],
                test="no",
            ),
            "ch99": _summary(),
        },
        days={"2026-11-02": {"ms": "a lot"}},
        quiz={"2026-11-02": {"doneAt": 1, "ids": "x", "score": None}},
    )
    d = maths10.digest(junk)
    c = d["chapters"]["ch04"]
    assert c["m"] == 100 and c["mastered"] == 0 and c["test"] is None
    assert list(d["chapters"]) == ["ch04"]  # ch99 is not a chapter
    assert d["lessons"]["ch04"][0]["m"] == 0 and d["lessons"]["ch04"][0]["id"] == "5"
    assert len(d["mistakes"][0]["name"]) == 120 and d["mistakes"][0]["n"] == 0
    assert d["study_days"] == [] and d["quizzes"] == [
        {"week": "2026-11-02", "score": 0, "total": 0}
    ]
    assert maths10.digest({}) == {
        "v": 1,
        "chapters": {},
        "lessons": {},
        "mistakes": [],
        "study_days": [],
        "quizzes": [],
        "last_active": 0,
    }


def test_the_class_view_counts_the_last_four_weeks_from_today():
    d = maths10.digest(_state())
    v = maths10.student_view(d, today=date(2026, 11, 20))
    assert v["started"] and v["chapters_started"] == 1
    assert v["mastery"] == round(46 / 14)  # over the whole book
    assert v["study_days_4w"] == 2  # 2 and 3 Nov; not 1 Sep
    assert [q.week for q in v["quizzes"]] == [
        "2026-10-26"
    ]  # this week and the 3 before (from 26 Oct)
    assert v["chapters"][0].test_score == 7 and v["chapters"][0].lessons_mastered == 2
    later = maths10.student_view(d, today=date(2026, 12, 20))
    assert later["study_days_4w"] == 0 and later["quizzes"] == []
    nothing = maths10.student_view(None, today=date(2026, 11, 20))
    assert not nothing["started"] and nothing["mastery"] == 0 and nothing["last_active_at"] is None


def test_one_students_detail():
    det = maths10.student_detail(maths10.digest(_state()), today=date(2026, 11, 20))
    assert [row.lesson for row in det["lessons"]["ch04"]] == ["recap", "formula"]
    assert det["lessons"]["ch04"][0].practised and det["lessons"]["ch04"][1].last_seen_at is None
    assert det["study_days"] == ["2026-11-02", "2026-11-03"]  # the last 8 weeks
    assert [q.week for q in det["all_quizzes"]] == ["2026-10-26", "2026-08-03"]
    assert det["mistakes"][0].times == 3


# ---------------------------------------------------------------- the row
def test_the_row_carries_the_school_and_student_given_and_the_record_as_sent():
    school, student = str(uuid.uuid4()), str(uuid.uuid4())
    body = _put(_state(), student_id=str(uuid.uuid4()))  # ignored, never trusted
    put, state = _read(body)
    p = maths10.write_params(put, state, school_id=school, student_id=student, expected=4)
    assert (p["school"], p["student"], p["expected"]) == (school, student, 4)
    assert json.loads(p["state"]) == _state() and p["size"] == len(p["state"].encode())
    assert json.loads(p["digest"])["chapters"]["ch04"]["m"] == 46
    assert p["client_at"] == T0 + 10 and p["active_at"].timestamp() * 1000 == T0 + 99
    assert p["app"] == "web"


# ---------------------------------------------------------------- who
def _principal(role: Role) -> Principal:
    return Principal(
        user_id=str(uuid.uuid4()),
        school_id=str(uuid.uuid4()),
        role=role,
        permissions=frozenset(ROLE_PERMISSIONS[role]),
    )


def test_students_write_and_read_their_own_and_only_staff_read_others():
    student = _principal(Role.STUDENT)
    assert student.has(Permission.SUBMISSION_WRITE) and student.has(Permission.LMS_READ)
    assert not student.has(Permission.SUBMISSION_READ)
    assert _principal(Role.TEACHER).has(Permission.SUBMISSION_READ)


@dataclass
class _NoStudentDb:
    """A session whose students lookup finds nothing: the caller is not a pupil."""

    async def execute(self, *_a, **_k):
        class _R:
            def first(self):
                return None

        return _R()


class _Resp:
    headers: dict

    def __init__(self):
        self.headers = {}


def test_a_login_that_is_not_a_student_cannot_write_or_read_mine():
    p = _principal(Role.TEACHER)
    req = _Req(json.dumps(_put()).encode(), {"if-match": '"0"'})
    with pytest.raises(ForbiddenError):
        asyncio.run(maths10.save_my_progress(req, _Resp(), principal=p, db=_NoStudentDb()))
    with pytest.raises(ForbiddenError):
        asyncio.run(maths10.my_progress(_Resp(), principal=p, db=_NoStudentDb()))


def test_a_write_without_if_match_is_refused_before_anything_else():
    req = _Req(json.dumps(_put()).encode(), {})
    with pytest.raises(maths10.VersionRequired) as err:
        asyncio.run(
            maths10.save_my_progress(
                req, _Resp(), principal=_principal(Role.STUDENT), db=_NoStudentDb()
            )
        )
    assert err.value.status_code == 428


def test_the_status_says_the_api_is_here_and_needs_no_sign_in():
    assert asyncio.run(maths10.status()) == {"available": True, "max_bytes": MATHS10_MAX_BYTES}
