"""Manage Exam could not add an exam (Principal TEST 2 BUG-044 re-test, 25 Nov).

1. Classes with no session (Add Class Details, the super-admin's Add Class,
   imports) were left out of the Session > Class picker: the API now lists them
   with every session (backend test_sheet_r7_044_sessionless_classes.py).
2. The notice for a class with no year / semester now links to Add Class Details.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "exam-management" / "manage-exam" / "page.tsx").read_text(encoding="utf-8")
ROUTE = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "academics.py").read_text(encoding="utf-8")


def test_a_class_without_a_session_is_in_every_session():
    assert "or_(cls.academic_year_id == academic_year_id, cls.academic_year_id.is_(None))" in ROUTE


def test_no_year_semester_notice_links_to_add_class_details():
    assert 'import Link from "@principal/link";' in PAGE
    notice = PAGE[PAGE.index("{classId && cyds.length === 0 && !cydQ.isLoading && ("):]
    notice = notice[:notice.index("</p>")]
    assert '<Link href="/academics/class-details"' in notice
    assert "Academics → Classes & Sections</Link>" in notice
