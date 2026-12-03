"""HR-064: a salary head's code is refused on Edit when another head has it, as on Add.

Add refused a duplicate code case-insensitively, but the Edit modal went
straight to the save, so editing STAFF WELFARE FUND to QB01 left two heads on
one code. Both paths now share one check; an edit that keeps the head's own
code is never refused.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (
    ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
    / "employee-salary" / "salary-head" / "page.tsx"
)


def _source() -> str:
    return PAGE.read_text(encoding="utf-8")


def test_one_check_for_add_and_edit() -> None:
    source = _source()
    assert "const codeTaken = (value: string, exceptId?: string) =>" in source
    # Case-insensitive, other rows only.
    assert "r.id !== exceptId && r.code.trim().toLowerCase() === want" in source
    # An edit keeping its own code passes.
    assert "if (own && own.code.trim().toLowerCase() === want) return false;" in source


def test_add_uses_it() -> None:
    submit = _source().split("async function submit()", 1)[1].split("async function saveEdit", 1)[0]
    assert "if (codeTaken(code))" in submit
    assert "A salary head with code ${code.trim()} already exists" in submit


def test_edit_uses_it_in_the_modal_and_before_saving() -> None:
    source = _source()
    save_edit = source.split("async function saveEdit(next: Head)", 1)[1].split("store.update", 1)[0]
    assert "codeTaken(next.code, next.id)" in save_edit
    assert "codeTaken={(c) => codeTaken(c, editRow.id)}" in source
    modal = source.split("function EditModal(", 1)[1]
    save = modal.split("function save()", 1)[1].split("onSave(", 1)[0]
    assert "if (codeTaken(code)) return setError(`A salary head with code ${code.trim()} already exists`);" in save
