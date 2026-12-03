"""Student BUG-007 (re-test): no Change button once the teacher has checked the
work, or once the due date has gone - and the card says which.

The server decides (`change_locked` in erp-service homework.py, tested in
backend/erp-service/tests/test_student_homework_lock.py) and sends
`locked_reason`; the page must follow it rather than re-derive the rule, and
print the same words the server refuses a change with.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "assignments" / "page.tsx"
TYPES = ERP / "packages" / "shared-api" / "src" / "types.ts"
ROUTE = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "homework.py"


def test_the_card_says_why_it_is_locked() -> None:
    src = PAGE.read_text(encoding="utf-8")
    assert 'checked: "Checked by your teacher. It can no longer be changed."' in src
    assert 'due_passed: "The due date has passed."' in src
    assert "LOCK_MESSAGES[t.locked_reason]" in src


def test_the_button_follows_the_server() -> None:
    src = PAGE.read_text(encoding="utf-8")
    assert "{t.can_submit ? (" in src
    # The label no longer guesses "checked" from a grade, which an AI mark sets too.
    assert 'sub.status === "reviewed" || sub.grade ? "Checked"' not in src
    assert 'locked_reason?: "checked" | "due_passed" | null;' in TYPES.read_text(encoding="utf-8")


def test_the_server_sends_the_reason_and_refuses_with_the_same_words() -> None:
    src = ROUTE.read_text(encoding="utf-8")
    assert '"locked_reason": change_locked(sub, r, today),' in src
    assert "and change_locked(sub, r, today) is None" in src
    assert "raise AppError(LOCK_MESSAGES[locked])" in src
