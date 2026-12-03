"""LMS-097: publishing a draft from Edit Assignment tells the class.

Create stores a draft with notify off, and Edit read that back as the teacher's
choice. Unticking "Save as a draft" left "Notify students & parents" unticked,
so the student saw the assignment but got no bell. The server only notifies on
the draft-to-published step when notify is on, so Edit has to start it ticked.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "assignments" / "page.tsx"
ROUTE = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "homework.py"


def test_opening_a_draft_starts_with_notify_ticked() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'setNotifyClass(h.publish_status === "draft" ? true : (h.notify ?? true))' in source


def test_the_server_still_notifies_on_the_publish_step() -> None:
    source = ROUTE.read_text(encoding="utf-8")
    assert 'if was_draft and row.publish_status == "published" and row.notify:' in source
