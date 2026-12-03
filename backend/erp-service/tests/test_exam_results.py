"""Grading bands and datesheet validation.

The grade a student gets used to be free text a teacher typed per result; it is
now derived from a grading scheme's percentage bands. These pin the band lookup
and the validation that stops a school defining bands that overlap or invert.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.exam_papers import (  # noqa: E402
    DEFAULT_BANDS,
    _check_bands,
    _grade_for,
    _remarks_after,
)
from app.schemas import ExamMarkIn, ExamMarksSave, ExamPaperIn, GradeBand  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"
STUDENT = "22222222-2222-2222-2222-222222222222"
PAPER = "33333333-3333-3333-3333-333333333333"


class _Mark:
    """A stored exam_marks row, as the save handler finds it."""

    def __init__(self, remarks=None, marks_obtained=None, is_absent=False):
        self.student_id = STUDENT
        self.remarks = remarks
        self.marks_obtained = marks_obtained
        self.is_absent = is_absent
        self.grade_letter = None


class _Paper:
    id = PAPER
    exam_id = "44444444-4444-4444-4444-444444444444"
    subject_id = "55555555-5555-5555-5555-555555555555"
    subject_name = "Science"
    max_marks = 100


class _Exam:
    id = _Paper.exam_id
    result_status = "not_published"


@pytest.mark.parametrize(
    ("pct", "grade"),
    [(100, "A+"), (91, "A+"), (90, "A"), (75, "B+"), (33, "D"), (32, "E"), (0, "E")],
)
def test_default_bands_cover_the_range(pct, grade):
    assert _grade_for(pct, DEFAULT_BANDS) == grade


def test_default_bands_have_no_gaps():
    ordered = sorted(DEFAULT_BANDS, key=lambda b: b["min_pct"])
    assert ordered[0]["min_pct"] == 0
    assert ordered[-1]["max_pct"] == 100
    for a, b in zip(ordered, ordered[1:]):
        assert b["min_pct"] == a["max_pct"] + 1, f"gap between {a['grade']} and {b['grade']}"


def test_unmarked_paper_has_no_grade():
    # None means "not marked", which is not the same as scoring zero.
    assert _grade_for(None, DEFAULT_BANDS) is None


def test_grade_is_none_when_no_band_matches():
    assert _grade_for(50, [{"grade": "A", "min_pct": 90, "max_pct": 100}]) is None


# EXM-008: "Grade boundary with decimal percentage between bands". The starter
# ladder is written in whole numbers (A 81-90, A+ 91-100), so 90.5% fell in the
# hole between two bands and the paper was saved with no grade at all - the
# badge read "-". A fraction now lands on the band below it: 90.5% is an A, not
# an A+. Rounding down is the conservative read - nobody is lifted into a grade
# whose minimum they did not reach - and the case accepts either.
@pytest.mark.parametrize(
    ("pct", "grade"),
    [
        (90.5, "A"),    # the case's own mark: between A and A+, so it is an A
        (90.1, "A"),
        (90.9, "A"),
        (32.5, "E"),    # the gap at the bottom: E is 0-32, D starts at 33
        (40.5, "D"),    # D is 33-40, C starts at 41
        (80.5, "B+"),   # B+ is 71-80, A starts at 81
        (100.5, "A+"),  # above the top band's max (bonus marks), still the top grade
    ],
)
def test_exm_008_a_fraction_between_bands_still_gets_a_grade(pct, grade):
    assert _grade_for(pct, DEFAULT_BANDS) == grade


def test_exm_008_below_the_lowest_band_is_still_ungraded():
    # The ladder fallback must not invent a grade a scheme never defined.
    sparse = [{"grade": "A", "min_pct": 90, "max_pct": 100}]
    assert _grade_for(89.5, sparse) is None
    assert _grade_for(0, sparse) is None
    assert _grade_for(90.5, sparse) == "A"


def test_exm_008_every_fraction_across_the_ladder_has_a_grade():
    # Nothing from 0 to 100 may come back ungraded with the default ladder.
    for tenth in range(0, 1001):
        pct = tenth / 10
        assert _grade_for(pct, DEFAULT_BANDS) is not None, f"{pct}% has no grade"


def test_bands_are_returned_high_to_low():
    out = _check_bands([
        GradeBand(grade="C", min_pct=0, max_pct=49),
        GradeBand(grade="A", min_pct=80, max_pct=100),
        GradeBand(grade="B", min_pct=50, max_pct=79),
    ])
    assert [b["grade"] for b in out] == ["A", "B", "C"]


def test_overlapping_bands_are_rejected():
    with pytest.raises(AppError):
        _check_bands([
            GradeBand(grade="A", min_pct=80, max_pct=100),
            GradeBand(grade="B", min_pct=70, max_pct=85),
        ])


def test_inverted_band_is_rejected():
    with pytest.raises(AppError):
        _check_bands([GradeBand(grade="A", min_pct=90, max_pct=10)])


def test_touching_bands_are_rejected_as_overlap():
    # 0-50 and 50-100 both claim 50 — a mark must land in exactly one band.
    with pytest.raises(AppError):
        _check_bands([
            GradeBand(grade="P", min_pct=0, max_pct=50),
            GradeBand(grade="Q", min_pct=50, max_pct=100),
        ])


def test_band_percentages_must_be_within_range():
    with pytest.raises(ValidationError):
        GradeBand(grade="A", min_pct=-1, max_pct=100)
    with pytest.raises(ValidationError):
        GradeBand(grade="A", min_pct=0, max_pct=101)


def test_paper_defaults_are_sane():
    p = ExamPaperIn(subject_name="Mathematics")
    assert p.max_marks == 100
    assert p.pass_marks == 33
    assert p.pass_marks < p.max_marks


def test_paper_rejects_zero_max_marks():
    with pytest.raises(ValidationError):
        ExamPaperIn(subject_name="Mathematics", max_marks=0)


# --- EXM-075: the all-subjects sheet must not wipe a per-paper remark --------
# "Manage All Exam Result" edits a whole exam at once and has no remarks column,
# so its save sends marks with the field left out. That used to be written
# straight over the stored remark, silently losing what a teacher had typed on
# the single-paper screen.
def test_exm_075_a_save_that_omits_remarks_keeps_the_stored_one():
    row = ExamMarkIn(student_id=STUDENT, marks_obtained=47)
    assert "remarks" not in row.model_fields_set
    assert _remarks_after(row, _Mark(remarks="Excellent work")) == "Excellent work"


def test_exm_075_a_remark_that_is_sent_is_written():
    row = ExamMarkIn(student_id=STUDENT, marks_obtained=47, remarks="Much better")
    assert _remarks_after(row, _Mark(remarks="Excellent work")) == "Much better"


def test_exm_075_a_remark_sent_as_null_clears_it():
    # The single-paper screen sends the field every time, so emptying its box
    # must still erase the remark.
    row = ExamMarkIn(student_id=STUDENT, marks_obtained=47, remarks=None)
    assert "remarks" in row.model_fields_set
    assert _remarks_after(row, _Mark(remarks="Excellent work")) is None


def test_exm_075_a_first_mark_has_no_remark():
    assert _remarks_after(ExamMarkIn(student_id=STUDENT, marks_obtained=47), None) is None


def test_exm_075_the_grid_save_leaves_the_remark_on_the_row(monkeypatch):
    """The case itself: change a mark on the all-subjects sheet, keep the remark."""
    import asyncio

    from app.api.routes import exam_papers as ep

    mark = _Mark(remarks="Excellent work", marks_obtained=46)

    class _Scalars:
        def scalars(self):
            return iter([mark])

    class DB:
        committed = False

        async def execute(self, stmt, params=None):
            return _Scalars()

        async def flush(self):
            pass

        async def refresh(self, obj):
            pass

        async def commit(self):
            self.committed = True

    class _Repo:
        def __init__(self, db):
            pass

        async def get(self, paper_id):
            return _Paper()

    async def _exam(db, exam_id):
        return _Exam()

    async def _none(*a, **k):
        return None

    async def _bands(db, exam):
        return DEFAULT_BANDS

    monkeypatch.setattr(ep, "ExamPaperRepository", _Repo)
    monkeypatch.setattr(ep, "_exam_or_404", _exam)
    monkeypatch.setattr(ep, "assert_marks_open", lambda exam: None)
    monkeypatch.setattr(ep, "marking_sections", _none)
    monkeypatch.setattr(ep, "_bands_for", _bands)
    monkeypatch.setattr(ep, "_recompute", _none)
    monkeypatch.setattr(ep, "paper_marks", _none)
    monkeypatch.setattr(ep, "active_school_id", lambda principal: SCHOOL)

    db = DB()
    body = ExamMarksSave(marks=[ExamMarkIn(student_id=STUDENT, marks_obtained=47)])
    asyncio.run(ep.save_marks(
        PAPER, body, Principal(user_id="u-1", school_id=SCHOOL, role=Role.PRINCIPAL), db,
    ))

    assert db.committed
    assert mark.marks_obtained == 47  # the mark the sheet changed went in
    assert mark.remarks == "Excellent work"  # and the remark it never asked about stayed
