"""XP-005: the bell's "Exam scheduled" opens Exam Schedule, where the exam is.

The student bell sent every "exam" notification to Quizzes & Exams, which does
not list a written exam. Written and online exams share the kind, and only the
title online_exams.py writes tells them apart, so these tests pin the title too.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
TOPBAR = ERP / "frontend" / "website" / "portals" / "student" / "components" / "shell" / "Topbar.tsx"
ONLINE_EXAMS = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "online_exams.py"


def test_a_written_exam_opens_exam_schedule() -> None:
    assert 'exam: "/exams",' in TOPBAR.read_text(encoding="utf-8")


def test_an_online_exam_still_opens_quizzes_and_exams() -> None:
    source = TOPBAR.read_text(encoding="utf-8")
    assert re.search(r'/\^\(Quiz\|Online exam\) /\.test\(n\.title\)\) return "/online-exams"', source)
    assert "hrefFor={notificationHref}" in source


def test_the_online_exam_titles_are_the_ones_the_bell_looks_for() -> None:
    source = ONLINE_EXAMS.read_text(encoding="utf-8")
    assert source.count("""{'Quiz' if""") == 2
    assert "'Online exam'} scheduled:" in source
