"""SP-049: the student's profile avatar has no camera badge, because it uploads nothing."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "profile" / "page.tsx"


def test_the_avatar_has_no_camera_badge() -> None:
    assert "Camera" not in PAGE.read_text(encoding="utf-8")
