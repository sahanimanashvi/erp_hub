"""SP-140: a message over the limit says so, instead of doing nothing.

The server refuses more than 4,000 characters; the composer gave no reason.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "messages" / "page.tsx"
SCHEMAS = ERP / "backend" / "comm-service" / "app" / "schemas.py"
# The screen itself is shared by the parent, staff and student portals since the
# round-4 bug sheet (Teacher TEST 2 BUG-021); each page passes only its own text.
SHARED = ERP / "frontend" / "website" / "components" / "messages" / "Messages.tsx"


def _source() -> str:
    return PAGE.read_text(encoding="utf-8") + SHARED.read_text(encoding="utf-8")


def test_the_composer_limit_is_the_servers() -> None:
    limit = re.search(r"const MAX_MESSAGE = (\d+);", _source())
    assert limit is not None
    assert f"body: str = Field(min_length=1, max_length={limit.group(1)})" in SCHEMAS.read_text(encoding="utf-8")


def test_too_long_is_explained_and_not_sent() -> None:
    source = _source()
    assert "This message is too long:" in source
    assert "if (tooLong) return;" in source
    assert "disabled={nothingToSend || tooLong || send.isPending}" in source
