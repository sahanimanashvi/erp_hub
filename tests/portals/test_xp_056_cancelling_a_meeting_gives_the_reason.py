"""XP-056: a teacher cancelling a meeting can tell the family why.

The bell and the family's Meetings page already show `cancelled_reason`, but the
cancel dialog had no field for one, so every family read "Cancelled by teacher".
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEBSITE = ERP / "frontend" / "website"
PAGE = WEBSITE / "app" / "(staff)" / "staff" / "(app)" / "meetings" / "page.tsx"
MODAL = WEBSITE / "portals" / "staff" / "components" / "actions.tsx"


def test_the_dialog_asks_for_a_reason_and_sends_it() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "Reason for the family" in source
    assert 'cancelled_reason: cancelReason.trim() || "Cancelled by teacher"' in source


def test_a_reason_typed_for_one_meeting_does_not_carry_to_the_next() -> None:
    assert 'setCancelReason(""); setCancelling(m);' in PAGE.read_text(encoding="utf-8")


def test_the_confirm_modal_shows_what_it_is_given() -> None:
    assert "{message}</p>{children}</div>" in MODAL.read_text(encoding="utf-8")
