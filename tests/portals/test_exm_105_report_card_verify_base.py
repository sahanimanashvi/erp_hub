"""EXM-105: the report card's verification link points at the portal's own page.

Generate Report Card sent `${origin}/verify` as the base the printed "Verify
at …" line is built from, but the verify page is this portal's own and lives
at `/app/verify/<token>` — `/verify` at the origin's root is the website's
404. CERT-048 settled that for certificates and left this screen behind.

This reads the source rather than a running portal: the defect is a literal in
the issue call, and the document is rendered once, the moment it is numbered,
so a base corrected afterwards can never reach a card already issued.
"""

from __future__ import annotations

import pathlib
import re

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
    / "result-management"
    / "generate-report-card"
    / "page.tsx"
)

VERIFY_BASE = re.compile(r"verify_base_url:[^\n]*`\$\{window\.location\.origin\}(/[^`]*)`")


def test_the_issue_call_sends_a_verify_base() -> None:
    """Without one, doc_issue stores document.verify_url = "" and the card's
    conditional block prints nothing at all."""
    assert VERIFY_BASE.search(PAGE.read_text()), (
        "Generate Report Card no longer sends a verify_base_url built from the "
        "window origin; an issued card would carry no verification link"
    )


def test_that_base_is_the_portal_s_own_verify_page() -> None:
    match = VERIFY_BASE.search(PAGE.read_text())
    assert match is not None
    assert match.group(1) == "/app/verify", (
        f"report cards would print {match.group(1)}/<token>, which is not the "
        "principal portal's verify page (/app/verify/<token>)"
    )
