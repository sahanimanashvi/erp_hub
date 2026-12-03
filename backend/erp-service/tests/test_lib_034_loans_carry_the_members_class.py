"""LIB-034: Recently Issued Books shows each member's class under their name.

The loans endpoint returned no class, and the page hard-coded "—" for every row.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
from datetime import date
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import library as routes  # noqa: E402

WEB = _HERE.parents[3] / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "library" / "page.tsx"


def _row(name, cls, sec):
    return types.SimpleNamespace(
        id="l1", book_id="b1", student_id="s1", student_name=name, book_title="QA Test Book 1", author=None,
        issued_at=date(2026, 10, 31), due_date=date(2026, 11, 7), returned_at=None, fine_amount=0, status="issued",
        class_name=cls, section_name=sec,
    )


class _Db:
    def __init__(self, rows):
        self.rows, self.sql = rows, ""

    async def execute(self, sql, *_a):
        self.sql = str(sql)
        return types.SimpleNamespace(all=lambda: self.rows)


def test_lib_034_each_loan_carries_its_members_class() -> None:
    db = _Db([_row("QA Student One", "Class 5", "A"), _row("QA Student Nine", "Class 9", None),
              _row("Left School", None, None)])
    out = asyncio.run(routes.list_loans(True, types.SimpleNamespace(), db))
    assert [r["class_label"] for r in out] == ["Class 5 · A", "Class 9", None]
    assert "LEFT JOIN sections sec ON sec.id = st.section_id" in db.sql
    assert "WHERE l.status = 'issued'" in db.sql


def test_lib_034_the_page_shows_it_instead_of_a_dash() -> None:
    source = WEB.read_text(encoding="utf-8")
    assert 'memberClass: l.class_label || "—",' in source
    assert 'memberClass: "—",' not in source
