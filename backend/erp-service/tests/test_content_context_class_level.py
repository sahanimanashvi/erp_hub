"""The class a school calls "Class 1" is not the one `classes.level` says it is.

`level` is the Class Sequence shown in Academics, so a school with three
pre-primary years has Class 1 at level 4 and Class 10 at level 13 — both are
live in the dev database today. The content bank is keyed on the real grade, so
reading `level` would hand Class 1 the Class 4 syllabus: wrong content, served
confidently, with nothing raised anywhere. Hence `class_level`, and hence this.

The rule it has to keep: when the grade cannot be told, say None. A missing
syllabus is a blank page; a guessed one is a lie.
"""

from __future__ import annotations

import os
import types

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402

from app.api.routes.content_context import class_level, offering_of  # noqa: E402


def _class(name: str, level: int):
    return types.SimpleNamespace(name=name, level=level)


@pytest.mark.parametrize(("name", "level", "grade"), [
    # The offset school: the name is right and `level` is three out.
    ("Class 1", 4, 1),
    ("Class 10", 13, 10),
    # The aligned school: same answer, which is why the bug stays hidden.
    ("Class 1", 1, 1),
    ("Class 12", 12, 12),
    # No number in the name, so the sequence is all there is.
    ("Class X", 0, 10),
    ("Grade 7", 0, 7),
    ("Std. 5", 0, 5),
    ("10", 0, 10),
])
def test_reads_the_grade_from_the_name(name, level, grade):
    assert class_level(_class(name, level)) == grade


@pytest.mark.parametrize(("name", "level"), [
    ("Nursery", 0),
    ("LKG", 0),
    ("UKG", 0),
    ("Jr. KG", 1),
    ("Playgroup", 1),
    # The one that proves the point: no digit, a plausible `level`, and still
    # below class 1. Falling back here would teach it the Class 2 syllabus.
    ("Pre-Primary", 2),
    # A college class. The bank is school classes 1-12 and has nothing for it.
    ("B.Com Year 1", 1),
    # Out of the bank's range, from either source.
    ("Class 13", 13),
    ("Class 0", 0),
])
def test_says_none_rather_than_guessing(name, level):
    assert class_level(_class(name, level)) is None


def _subject(**kw):
    return types.SimpleNamespace(content_offering=None, content_subject=None, **kw)


def test_per_class_subject_carries_its_whole_offering():
    subject = _subject()
    subject.content_offering = "cbse.10.math"
    assert offering_of(subject, board="cbse", level=10) == "cbse.10.math"


def test_school_wide_subject_composes_the_offering_per_class():
    """One row, shared by every class that teaches it, so the class comes from
    the question rather than the row."""
    subject = _subject()
    subject.content_subject = "math"
    assert offering_of(subject, board="cbse", level=6) == "cbse.6.math"
    assert offering_of(subject, board="cbse", level=10) == "cbse.10.math"


def test_school_wide_subject_resolves_to_nothing_without_a_grade():
    subject = _subject()
    subject.content_subject = "math"
    assert offering_of(subject, board="cbse", level=None) is None
    assert offering_of(subject, board=None, level=10) is None
