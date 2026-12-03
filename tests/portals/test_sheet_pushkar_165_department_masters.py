"""Pushkar's sheet BUG-165 (Employee - Add employee).

"in add emp form for selecting department dropdown showing different department
from what we custom department we added". The form reads the school's
Departments master, but while that request was in flight the hook returned the
built-in list (Mathematics, Science, ...), so a dropdown opened straight away
offered departments the school never added. The hooks now return nothing until
the school's list has loaded; the built-in lists only stand in for a school
that has saved none.

There is no JS test runner in this frontend, so this reads the source.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
MASTERS = ERP / "frontend" / "website" / "portals" / "principal" / "lib" / "staff-masters.ts"


def _hook(src: str, name: str) -> str:
    start = src.index(f"export function {name}(")
    nxt = src.find("export function ", start + 1)
    return src[start : nxt if nxt != -1 else len(src)]


def test_bug_165_no_stand_in_list_while_loading() -> None:
    src = MASTERS.read_text(encoding="utf-8")
    for name in ("useDepartmentNames", "useDesignationNames"):
        body = _hook(src, name)
        pending = body.find("if (q.isPending) return [];")
        assert pending != -1, f"{name} must return [] while the school's list loads"
        # The guard comes before any fallback to the built-in list ...
        fallback = re.search(r"DEFAULT_(DEPARTMENTS|DESIGNATIONS)", body)
        assert fallback and pending < fallback.start(), name
        # ... and the memo recomputes when loading ends.
        assert "q.isPending]" in body, name
