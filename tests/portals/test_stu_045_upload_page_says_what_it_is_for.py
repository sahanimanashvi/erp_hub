"""STU-045: Upload Student says what the page is for.

Everything else on /students/upload was already right - the card "Select
Session and Class" with Session, Fee Plan (REGULAR by default), Class, a
Section box that waits for a class, "Select Excel File" with Browse and
"Download Sample Excel for Upload", and an Upload button that stays disabled
until there is a file, a session and a class. The one thing missing was the
sentence that says what the screen does: "Bulk-admit students into a session
and class from an Excel/CSV file." It appeared nowhere on the page.

The heading itself lives in the top bar - `PageTitle` renders nothing where it
sits - so a page that wants a subtitle has to carry it, which is what
Certificates already does for the same reason. This page now does too.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so these read the page's source as WEB-028's do; the browser walk in
the PR covers the rendered screen and the disabled Upload button.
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
    / "students"
    / "upload"
    / "page.tsx"
)

SUBTITLE = "Bulk-admit students into a session and class from an Excel/CSV file."


def _source() -> str:
    return PAGE.read_text()


def test_the_page_carries_its_subtitle() -> None:
    """The defect exactly: the sentence was nowhere on the page."""
    assert SUBTITLE in _source(), "Upload Student no longer says what it is for"


def test_the_subtitle_is_shown_and_not_just_stored() -> None:
    """In the markup, not in a comment or a prop nobody renders."""
    source = _source()
    rendered = re.search(
        r"<p className=\"[^\"]*text-sm text-slate-500[^\"]*\">\s*" + re.escape(SUBTITLE),
        source,
    )
    assert rendered, "the subtitle is in the file but not rendered as the page's subtitle line"


def test_the_page_still_names_itself_in_the_top_bar() -> None:
    """The title the case reads first, which comes from PageTitle."""
    assert '<PageTitle>{"Upload Student"}</PageTitle>' in _source()


def test_the_rest_of_the_case_is_still_on_the_page() -> None:
    """Every other label the case lists, so a fix here cannot cost one."""
    source = _source()
    for expected in (
        "Select Session and Class",
        "Fee Plan",
        "Select class first",
        "Select Excel File",
        "Download Sample Excel for Upload",
    ):
        assert expected in source, f"the page no longer shows {expected!r}"


def test_upload_stays_disabled_until_there_is_something_to_upload() -> None:
    """The case's last clause: a file, a session and a class."""
    guards = re.findall(r"disabled=\{([^}]*)\}", _source())
    upload = [g for g in guards if "file" in g]
    assert upload, f"no Upload guard looks at the chosen file: {guards}"
    for needed in ("!file", "!session", "!klass"):
        assert any(needed in g for g in upload), (
            f"the Upload button can be pressed without {needed[1:]}: {upload}"
        )
