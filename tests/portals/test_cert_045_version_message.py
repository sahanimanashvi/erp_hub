"""CERT-045: saving over an issued layout says issued documents keep theirs.

The message read `issued_count` from the version just saved, which is 0 on a new
version, so the second sentence never appeared when it was needed.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "setup" / "document-templates" / "page.tsx"


def test_the_message_reads_the_version_being_replaced() -> None:
    assert "v.issued_count || latest?.issued_count" in PAGE.read_text(encoding="utf-8")
