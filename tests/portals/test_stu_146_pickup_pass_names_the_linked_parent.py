"""STU-146: a pickup pass names the parent linked to the student.

The pass read parent names only from the admission form's fields in the
student's profile, so a parent linked as a guardian record (what the profile
and the Parents screen show) printed the blank "Parent Name: -", "Guardian"
fallback meant for a student with nobody on record.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "pickup-id" / "page.tsx"


def test_the_passes_come_from_the_linked_guardians_first() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'queryFn: () => api.guardians()' in source
    assert "const linked = guardiansOf.get(s.id) ?? [];" in source
    assert "const listed = linked.length\n      ? linked.map(" in source
    assert ": adults.filter((a) => a.name);" in source


def test_a_pass_carries_its_own_parents_phone() -> None:
    assert '("phone" in a && a.phone) || base.contact' in PAGE.read_text(encoding="utf-8")


def test_generate_waits_for_the_parents() -> None:
    assert "disabled={targetStudents.length === 0 || guardiansQ.isLoading}" in PAGE.read_text(encoding="utf-8")
