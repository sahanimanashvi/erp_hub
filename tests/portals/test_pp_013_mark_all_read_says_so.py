"""PP-013: the bell's mark-all-read asks in the words of what it does.

P1 clicked "Mark all read" and was asked "Clear all 90? Yes / Cancel", which reads
as deleting the notifications; Yes only marks them read and keeps every one. The
bell is shared by every portal (packages/shared-ui/src/notification-bell.tsx).
"""

from __future__ import annotations

import pathlib

BELL = (pathlib.Path(__file__).resolve().parents[2] / "packages" / "shared-ui" / "src" / "notification-bell.tsx").read_text()


def test_pp_013_the_confirm_says_mark_as_read():
    assert "Mark all {unread} as read?" in BELL
    assert "Clear all {unread}?" not in BELL
