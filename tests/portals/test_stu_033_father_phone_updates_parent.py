"""STU-033: editing the father's phone on a student updates the parent record.

Two things kept the guardian's old number: the sync skipped a parent it already
had, and the edit body carries only the changed fields, so a new phone arrived
without the father's name and matched nobody.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEBSITE = ERP / "frontend" / "website"
PAGE = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "students" / "page.tsx"
GUARDIANS = WEBSITE / "portals" / "principal" / "lib" / "guardians.ts"


def test_an_existing_parent_gets_the_new_phone() -> None:
    source = GUARDIANS.read_text(encoding="utf-8")
    assert "const already = existing.find(" in source
    assert "if (already.id && p.phone && p.phone !== (already.phone ?? \"\").trim())" in source
    assert "await api.updateGuardian(already.id, { phone: p.phone });" in source


def test_the_edit_reads_parents_from_the_saved_record() -> None:
    source = PAGE.read_text(encoding="utf-8")
    edit = source.split("const updateMut = useMutation({", 1)[1].split("onSuccess", 1)[0]
    assert "const profile = { ...(saved.profile ?? {}), ...((body.profile ?? {}) as Record<string, unknown>) };" in edit
    assert "await syncGuardians(id, parentsFrom(profile as Record<string, string>));" in edit
