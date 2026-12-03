"""FEE-149: the cancellation reason belongs to the entry being cancelled.

On Fees > Imprest Accounts the tester cancelled a deposit with the reason
"wrong entry"; the server refused it ("would leave the account short...") and
they clicked Keep. They then cancelled the Rs 750 charge, typed "trip called
off" into a box that still held the old text, and the entry was stored as
"cancelled: wrong entrytrip called off".

The reason state was only ever cleared on success, so it survived both Keep and
opening the box on a different row. These tests read the source: the defect was
state left behind, which is visible in the component without a browser.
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
    / "fees"
    / "imprest"
    / "page.tsx"
)


def _source() -> str:
    return PAGE.read_text()


def test_opening_or_dismissing_the_box_goes_through_one_helper() -> None:
    """Only the useState declaration and the helper may touch setCancelId.

    Every other path has to go through the helper, because that is the only
    place the reason is cleared - a second raw setCancelId is how this comes
    back.
    """
    source = _source()
    raw = [
        line.strip()
        for line in source.splitlines()
        if "setCancelId" in line
        and "useState" not in line
        and "const askCancel" not in line
    ]
    assert raw == [], f"setCancelId is set without clearing the reason: {raw}"


def test_the_helper_clears_the_reason() -> None:
    source = _source()
    helper = re.search(r"const askCancel = \([^)]*\) => \{([^}]*)\}", source)
    assert helper is not None, "the askCancel helper is gone"
    body = helper.group(1)
    assert "setCancelId(id)" in body
    assert 'setReason("")' in body, "opening the cancel box keeps the previous reason"


def test_the_row_button_and_keep_both_use_it() -> None:
    source = _source()
    assert "onClick={() => askCancel(e.id)}" in source, "the row's Cancel button does not reset"
    assert "onClick={() => askCancel(null)}" in source, "Keep does not reset"


def test_a_reason_is_still_required() -> None:
    """Clearing the box must not make an empty reason saveable."""
    assert "reason.trim().length < 3" in _source()
