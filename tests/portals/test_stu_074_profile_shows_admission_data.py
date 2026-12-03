"""STU-074: the student's profile header names them, and Email is their own.

The header card had only the initials, the status badge and Portfolio; the name
was in the top bar alone. Student Details took Email from the first guardian, so
a student with their own address showed a parent's, the same as the parent cards.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "[id]" / "page.tsx"


def test_the_header_card_names_the_student_and_their_class() -> None:
    source = PAGE.read_text(encoding="utf-8")
    # The page header and the identity card both carry the name.
    assert '<h1 className="font-sans text-xl font-semibold text-ink-900">{name}</h1>' in source
    assert '<h2 className="font-sans text-lg font-bold text-ink-900">{name}</h2>' in source
    assert "{classLabel} · Admission No. {student.admission_no}" in source


def test_email_is_the_students_own_and_never_a_guardians() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'const email = profile.email || "—";' in source
    assert 'label="Email" value={email}' in source
    assert "primary?.email" not in source
