"""STU-153: the class teacher's attendance register lists pupils in roll order."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "attendance" / "page.tsx").read_text(encoding="utf-8")


def test_the_register_is_sorted_by_roll_numerically() -> None:
    body = PAGE[PAGE.index("const students = useMemo("):PAGE.index("[studentsQ.data]);")]
    assert "[...(studentsQ.data?.items ?? [])].sort(" in body
    # Numeric, so roll 10 comes after roll 9 and not after roll 1.
    assert "ra.localeCompare(rb, undefined, { numeric: true })" in body
    # No roll number yet: last.
    assert "if (!ra !== !rb) return ra ? -1 : 1;" in body
