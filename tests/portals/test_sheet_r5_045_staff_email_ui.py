"""Principal TEST 2 BUG-045: Employee Search's edit says where the login went.

The API now moves a linked login to the changed email
(backend/erp-service/tests/test_sheet_r5_045_*.py, auth-service change-email).
The screen refuses an email another employee already has before saving, and
the toast names the new sign-in address.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff" / "page.tsx").read_text(encoding="utf-8")


def test_sheet_r5_045_an_email_another_employee_has_is_refused_before_saving() -> None:
    upd = PAGE[PAGE.index("const updateMut = useMutation({"):PAGE.index("const [confirmDelete")]
    assert upd.index("if (clash) throw new Error(") < upd.index("await api.updateStaff(id, body)")
    assert "s.id !== id" in upd


def test_sheet_r5_045_the_toast_names_the_new_sign_in() -> None:
    upd = PAGE[PAGE.index("const updateMut = useMutation({"):PAGE.index("const [confirmDelete")]
    assert "they now sign in with ${r.moved}" in upd
