"""Principal TEST 2 BUG-044: an exam's datesheet holds the class's own subjects, once each.

Saving the papers took any subject of the school, and the same subject twice,
so an exam could carry more papers than its class has subjects.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.exam_papers import class_subject_problem, save_papers  # noqa: E402
from app.schemas import ExamPaperIn  # noqa: E402

C5, C6 = "class-5", "class-6"
SUBJECTS = [
    NS(id="s-maths", name="Maths", class_id=C5),
    NS(id="s-eng", name="English", class_id=C5),
    NS(id="s-sci6", name="Science", class_id=C6),
    NS(id="s-gk", name="GK", class_id=None),  # kept school-wide
]


def _new(*rows: tuple[str, str]):
    return [(None, ExamPaperIn(subject_id=i, subject_name=n)) for i, n in rows]


def test_the_class_subjects_once_each_are_accepted() -> None:
    assert class_subject_problem(_new(("s-maths", "Maths"), ("s-eng", "English"), ("s-gk", "GK")), SUBJECTS, C5, "Class 5") is None


def test_sheet_r5_044_the_same_subject_twice_is_refused() -> None:
    problem = class_subject_problem(_new(("s-maths", "Maths"), ("s-maths", "Maths")), SUBJECTS, C5, "Class 5")
    assert problem and "twice" in problem


def test_sheet_r5_044_another_class_subject_is_refused() -> None:
    problem = class_subject_problem(_new(("s-sci6", "Science")), SUBJECTS, C5, "Class 5")
    assert problem and "not a subject of Class 5" in problem


def test_sheet_r5_044_a_typed_name_the_class_lacks_is_refused() -> None:
    problem = class_subject_problem(_new((None, "Sanskrit")), SUBJECTS, C5, "Class 5")
    assert problem and "Sanskrit" in problem


def test_sheet_r5_044_never_more_papers_than_subjects() -> None:
    # Three saved papers whose subjects are unchanged are not re-judged one by one,
    # but the count is still held to the class's three subjects.
    olds = [NS(id=f"p{i}", subject_id=None, subject_name=n) for i, n in enumerate(["Maths", "English", "GK", "Art"])]
    pairs = [(o, ExamPaperIn(id=o.id, subject_name=o.subject_name)) for o in olds]
    problem = class_subject_problem(pairs, SUBJECTS, C5, "Class 5")
    assert problem and "3 subjects" in problem


def test_an_unchanged_saved_paper_is_not_rejudged() -> None:
    old = NS(id="p1", subject_id=None, subject_name="Old Drawing")
    assert class_subject_problem([(old, ExamPaperIn(id="p1", subject_name="Old Drawing", room="Hall B"))], SUBJECTS, C5, "Class 5") is None


def test_an_exam_without_a_class_is_only_held_to_once_each() -> None:
    assert class_subject_problem(_new(("s-sci6", "Science")), SUBJECTS, None, None) is None
    assert class_subject_problem(_new(("s-sci6", "Science"), ("s-sci6", "Science")), SUBJECTS, None, None)


def test_save_papers_runs_the_check() -> None:
    import inspect

    src = inspect.getsource(save_papers)
    assert "class_subject_problem(pairs, all_subjects, class_id, class_name)" in src
