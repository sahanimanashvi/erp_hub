"""XP-083: the student's Avg Score is the figure Grades and the parent quote.

The dashboard averaged per-paper percentages; Grades and the parent's dashboard
divide total marks by total maximum. Papers with different maximums made the same
child read 70% on one screen and 69% on the others.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "dashboard" / "page.tsx"


def test_the_average_is_total_marks_over_total_maximum() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "const overall = totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : 0;" in source


def test_the_average_of_percentages_is_gone() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "g.reduce((s, x) => s + pct(x), 0) / g.length" not in source
