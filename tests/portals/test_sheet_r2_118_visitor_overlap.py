"""Principal BUG-118 (re-test): the Log Visitor form refuses a second visit of
the same person that overlaps one they are in, as the API does
(erp-service tests/test_sheet_r2_118_visitor_overlap.py holds the server rule)."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "visitors" / "page.tsx").read_text(encoding="utf-8")
VALIDATE = PAGE[PAGE.index("function validate("):PAGE.index("export default function")]


def test_overlap_not_only_a_later_in_time() -> None:
    assert 'tin < (oout || "24:00") && oin < (tout || "24:00")' in VALIDATE
    assert "tin >= oin" not in VALIDATE
    assert "which overlaps this visit" in VALIDATE and "is still checked in from" in VALIDATE


def test_undated_old_visits_count_by_the_day_they_were_saved() -> None:
    assert "r.created_at ? new Date(r.created_at).toLocaleDateString(\"en-CA\")" in VALIDATE


def test_a_phone_is_compared_by_its_last_ten_digits() -> None:
    assert 'replace(/\\D/g, "")' in PAGE and "d.slice(-10)" in PAGE
