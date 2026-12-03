"""OC-099 — a class saved without its labels still reads as a class.

A row keeps both the ids and the labels it was scheduled with. The labels are
what the class read as on the day, so a stored one is never touched; but a form
that had not loaded its lists saves the ids with every label empty, and the
parent's Live Classes screen then shows that class with nothing but its title
and time while every sibling row reads "<class section> · subject · teacher".

`_missing_labels` fills the blanks for the response only, from the ids beside
them. Pinned here: what it fills, what it leaves alone, and that it asks the
database nothing when there is nothing to fill.
"""

from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.online_classes import _missing_labels  # noqa: E402

SECTION_6A = uuid.uuid4()
SUBJECT_MATHS = uuid.uuid4()
TEACHER_T1 = uuid.uuid4()


class _Row:
    """Only the columns `_missing_labels` reads."""

    def __init__(self, **kw):
        self.id = kw.pop("id", None) or uuid.uuid4()
        self.section_id = kw.pop("section_id", None)
        self.subject_id = kw.pop("subject_id", None)
        self.teacher_id = kw.pop("teacher_id", None)
        self.class_name = kw.pop("class_name", "")
        self.section_name = kw.pop("section_name", "")
        self.subject_name = kw.pop("subject_name", "")
        self.teacher_name = kw.pop("teacher_name", "")


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _StubSession:
    """Answers by the table the statement reads, and counts the asking."""

    def __init__(self):
        self.queries: list[str] = []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        self.queries.append(sql)
        if "FROM sections" in sql:
            return _Result([(SECTION_6A, "A", "Class 6")])
        if "FROM subjects" in sql:
            return _Result([(SUBJECT_MATHS, "Mathematics")])
        if "FROM staff" in sql:
            return _Result([(TEACHER_T1, "QA Teacher", "One")])
        return _Result([])


async def test_oc_099_fills_the_labels_a_class_was_saved_without():
    row = _Row(section_id=SECTION_6A, subject_id=SUBJECT_MATHS, teacher_id=TEACHER_T1)
    overlay = await _missing_labels(_StubSession(), [row])
    assert overlay[row.id] == {
        "class_name": "Class 6",
        # The wording the scheduling forms store themselves, so the filled row
        # reads like the rows beside it.
        "section_name": "Section A",
        "subject_name": "Mathematics",
        "teacher_name": "QA Teacher One",
    }


async def test_oc_099_never_overwrites_a_label_the_class_was_saved_with():
    """What a class read as on the day outranks what the records say today."""
    row = _Row(
        section_id=SECTION_6A, subject_id=SUBJECT_MATHS, teacher_id=TEACHER_T1,
        class_name="Class 6", section_name="Section A",
        subject_name="Maths", teacher_name="Mrs Rao",
    )
    assert await _missing_labels(_StubSession(), [row]) == {}


async def test_oc_099_fills_only_the_blank_half():
    row = _Row(section_id=SECTION_6A, teacher_id=TEACHER_T1, teacher_name="QA Principal")
    overlay = await _missing_labels(_StubSession(), [row])
    assert overlay[row.id] == {"class_name": "Class 6", "section_name": "Section A"}


async def test_oc_099_asks_nothing_when_every_row_is_labelled():
    db = _StubSession()
    rows = [
        _Row(section_id=SECTION_6A, subject_id=SUBJECT_MATHS, teacher_id=TEACHER_T1,
             class_name="Class 5", section_name="Section A",
             subject_name="Mathematics", teacher_name="QA Teacher One"),
    ]
    assert await _missing_labels(db, rows) == {}
    assert db.queries == []


async def test_oc_099_a_class_with_no_ids_is_left_as_it_is():
    """Nothing to resolve from, so nothing is invented."""
    row = _Row()
    db = _StubSession()
    assert await _missing_labels(db, [row]) == {}
    assert db.queries == []
