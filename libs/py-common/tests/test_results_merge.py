"""Merging the two mark stores — and which marks a family may see.

A school records marks in two places: the formal ERP store
(``erp_exams → exam_papers → exam_marks``), which has a release gate, and
lms-service's teacher gradebook (``exams → exam_results``), which has none.
``skolar_common.results`` reads both and merges them, and the rule worth
pinning here is the order of the two jobs it does:

* **match** the stores up, so a paper run through both is not counted twice;
* **gate**, so students and parents see a formal result only once released.

TCH-059 is what happens when those run the other way round: the caller filtered
the formal list first, so a held-back paper left no key to match on, and the
gradebook copy of the same mark appeared on the child's own grades page.

No database — ``merge_results`` is pure, and the decision is what is under test.
"""

from __future__ import annotations

from skolar_common.results import merge_results

MATHS_26 = {"subject": "Mathematics", "exam_date": "2026-10-26"}


def _formal(published: bool, **over):
    return {
        "exam": "QA T1 Weekly Test", "exam_type": "unit", "marks_obtained": 37.0,
        "max_marks": 50.0, "grade_letter": "B+", "remarks": None, "is_absent": False,
        "published": published, "source": "exam", **MATHS_26, **over,
    }


def _gradebook(**over):
    return {
        "exam": "QA T1 Weekly Test", "exam_type": "unit", "marks_obtained": 37.0,
        "max_marks": 50, "grade_letter": "B+", "remarks": "QA unpublished mark",
        "is_absent": False, **MATHS_26, **over,
    }


def _exams(rows):
    return [r["exam"] for r in rows]


def test_tch_059_held_back_paper_hides_its_gradebook_twin():
    """A result the school held back must not reach the family from the other store.

    The case: a 37/50 for a weekly test the staff Exams page shows as "Held
    back" was listed on the student's own My Grades page. Both stores held the
    paper; dropping the formal row first left nothing for the gradebook row to
    collide with, so it was shown instead of being suppressed.
    """
    out = merge_results([_formal(published=False)], [_gradebook()], published_only=True)
    assert out == [], f"a held-back paper leaked from the gradebook: {_exams(out)}"


def test_published_paper_wins_over_its_gradebook_twin():
    """The released formal record is the one shown — once, not twice."""
    out = merge_results([_formal(published=True)], [_gradebook()], published_only=True)
    assert len(out) == 1
    assert out[0]["source"] == "exam"
    assert out[0]["remarks"] is None  # the formal row, not the gradebook's


def test_gradebook_mark_with_no_formal_paper_is_still_shown():
    """The gradebook has no release gate: a class assessment is visible at once.

    The fix must not silence these — a teacher's own mark for a test the school
    never ran through Result Management is a real mark, and holding it back
    would empty the grades page for schools that only use the gradebook.
    """
    out = merge_results([], [_gradebook()], published_only=True)
    assert len(out) == 1
    assert out[0]["source"] == "gradebook"
    assert out[0]["published"] is True


def test_staff_readers_see_held_back_marks_and_no_duplicate():
    """published_only=False is the staff/report-card read: everything, still merged once."""
    out = merge_results([_formal(published=False)], [_gradebook()], published_only=False)
    assert len(out) == 1
    assert out[0]["source"] == "exam"
    assert out[0]["published"] is False


def test_a_different_paper_is_not_suppressed_by_a_held_back_one():
    """Suppression is per paper — same subject AND date — not per subject."""
    other = _gradebook(exam="QA Class Quiz", exam_date="2026-10-20")
    out = merge_results([_formal(published=False)], [_gradebook(), other], published_only=True)
    assert _exams(out) == ["QA Class Quiz"]
