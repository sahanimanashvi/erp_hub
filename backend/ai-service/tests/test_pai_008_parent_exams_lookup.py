"""PAI-008 — the Parent Assistant can say which exams are coming up.

A parent asked "Which exams are coming up for QA Student One?" and the assistant
said it could not access the exam details. The tool joined a generator with an
``await`` inside it, which makes it an async generator, so every call raised
``TypeError: can only join an iterable`` and the model was handed that error.

Its query also read only the section's own exams, while the Exams pages list the
class-year exams too and hold back drafts.

Database-free, as the whole erp-backend CI job is.
"""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import assistant  # noqa: E402

SQL = assistant._SECTION_EXAMS_SQL


class _Db:
    """Answers the tool's one query with the exams given for each section."""

    def __init__(self, by_section):
        self.by_section = by_section

    async def execute(self, _stmt, params):
        rows = self.by_section[params["sec"]]
        return SimpleNamespace(all=lambda: rows)


def _exam(name, start):
    return SimpleNamespace(
        name=name, exam_type="unit_test", start_date=start, end_date=start, result_status="upcoming"
    )


def _ask(monkeypatch, kids, by_section, **kwargs):
    async def children(_db, _p):
        return kids

    monkeypatch.setattr(assistant, "_children", children)
    return asyncio.run(assistant.parent_child_exams(_Db(by_section), SimpleNamespace(), **kwargs))


def _kid(first, section):
    return SimpleNamespace(id=first, section_id=section, first_name=first, last_name="QA")


def test_pai_008_the_tool_answers_rather_than_raising(monkeypatch):
    answer = _ask(monkeypatch, [_kid("One", "5-A")], {"5-A": [_exam("QA Mid Term", date(2026, 11, 20))]})
    assert answer.startswith("One QA — Exams:")
    assert "QA Mid Term" in answer
    assert "2026-11-20" in answer


def test_pai_008_each_child_gets_their_own_exams(monkeypatch):
    answer = _ask(
        monkeypatch,
        [_kid("One", "5-A"), _kid("Three", "6-A")],
        {"5-A": [_exam("QA Mid Term", date(2026, 11, 20))], "6-A": []},
    )
    one, three = answer.split("\n\n")
    assert "QA Mid Term" in one
    assert three == "Three QA — No exams scheduled for this class yet."


def test_pai_008_the_named_child_only(monkeypatch):
    answer = _ask(
        monkeypatch,
        [_kid("One", "5-A"), _kid("Three", "6-A")],
        {"5-A": [_exam("QA Mid Term", date(2026, 11, 20))], "6-A": [_exam("Other", date(2026, 11, 21))]},
        child="three",
    )
    assert answer.startswith("Three QA")
    assert "QA Mid Term" not in answer


def test_pai_008_class_year_exams_are_listed():
    assert "e.section_id IS NULL AND e.class_id =" in SQL


def test_pai_008_drafts_and_disabled_exams_are_not():
    assert "e.is_enabled" in SQL
    assert "e.schedule_published_at IS NOT NULL OR e.result_status = 'published'" in SQL
