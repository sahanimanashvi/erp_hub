"""Parent BUG-036 and BUG-038: awards rank a child against others, and a family
sees one only once its exam's result is out."""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.exam_tools import plan_awards  # noqa: E402
from app.api.routes.student_files import award_of_unpublished  # noqa: E402


def _ml(rows, toppers):
    return {"class_name": "Class 3", "exam_name": "Half Yearly", "rows": rows, "subject_toppers": toppers}


def _row(name, rank, pct):
    return {"student_id": name, "name": name, "class_rank": rank, "percentage": pct}


def test_a_child_alone_in_the_class_is_not_a_topper():
    ml = _ml([_row("Akash", 1, 54.0)], [{"subject": "Science", "marks": 54, "max": 100, "students": ["Akash"], "sat": 1}])
    assert plan_awards(ml, top_n=3, subject_toppers=True, distinction_pct=None) == []


def test_toppers_and_ranks_in_a_real_class():
    ml = _ml([_row("Akash", 1, 80.0), _row("Riya", 2, 70.0)],
             [{"subject": "Science", "marks": 80, "max": 100, "students": ["Akash"], "sat": 2},
              {"subject": "GK", "marks": 20, "max": 100, "students": ["Riya"], "sat": 2}])
    titles = {a["title"] for a in plan_awards(ml, top_n=3, subject_toppers=True, distinction_pct=None)}
    assert "Topper in Science, Half Yearly" in titles
    assert "1st in Class 3, Half Yearly" in titles and "2nd in Class 3, Half Yearly" in titles
    assert "Topper in GK, Half Yearly" not in titles  # 20% is not a pass


def test_an_award_waits_for_its_exams_result():
    rec = {"kind": "achievement", "title": "Topper in Science, Half Yearly"}
    assert award_of_unpublished(rec, ["Half Yearly"])
    assert not award_of_unpublished(rec, ["Unit Test 1"])
    assert not award_of_unpublished({"kind": "activity", "title": "Quiz, Half Yearly"}, ["Half Yearly"])
