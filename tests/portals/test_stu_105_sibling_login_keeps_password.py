"""STU-105: Create Login on a sibling whose guardian already has a login links the
child and does not show a password that was never set."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "ParentLoginSearch.tsx"
SOURCE = PAGE.read_text(encoding="utf-8")


def test_create_on_an_existing_login_is_marked_linked() -> None:
    assert "setIssued(r); setLinkedOnly(r.existed);" in SOURCE


def test_reset_still_shows_its_new_password() -> None:
    # Reset answers existed too, but it does set the password it returns.
    assert "onSuccess: (r) => { setIssued(r); setLinkedOnly(false); }" in SOURCE


def test_the_linked_box_says_unchanged_and_shows_no_password() -> None:
    linked = SOURCE[SOURCE.index("{issued && linkedOnly ? ("):SOURCE.index(") : issued && (")]
    assert "Linked to an existing parent login" in linked
    assert "Unchanged" in linked
    assert "issued.password" not in linked
