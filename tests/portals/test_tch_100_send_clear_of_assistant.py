"""TCH-100: the assistant button does not cover Send in the teacher's Messages.

The button is fixed at the page's bottom-right corner, right over the composer's last slot.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "messages" / "page.tsx"
# The screen itself is shared by the parent, staff and student portals since the
# round-4 bug sheet (Teacher TEST 2 BUG-021); each page passes only its own text.
SHARED = ERP / "frontend" / "website" / "components" / "messages" / "Messages.tsx"


def test_the_composer_leaves_room_for_the_assistant_button() -> None:
    assert '<div className="flex items-end gap-2 border-t border-slate-100 p-3 pr-20">' in SHARED.read_text(encoding="utf-8")
    assert "<Messages" in PAGE.read_text(encoding="utf-8")
