"""HR-015: Add Employee says what the form does, and names the login tick.

The form itself matched the case - the Employee section with its starred fields,
Work Experience Information, the nine Employee Documents rows all "Pending",
Login Details with Check Availability and Generate, Cancel and Save Employee -
but two bits of its wording did not:

  * the line 'Create a staff record - turn on "Enable login" to email them
    credentials.' was nowhere on the page, because the page named itself with a
    bare `PageTitle`, which renders nothing where it sits (it hands the heading
    to the top bar). Same cause as ADM-008 (#52), ADM-142 (#73) and HR-007
    (#219);
  * the tick that line refers to was labelled just "Enabled", so the sentence
    would have pointed at a control that did not exist by that name. The state
    behind it has always been `enableLogin`; only the label was short.
"""

from __future__ import annotations

import pathlib
import re

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
ADD_EMPLOYEE = (
    WEBSITE / "app" / "(principal)" / "app" / "(app)" / "staff" / "add" / "page.tsx"
)
UI = WEBSITE / "portals" / "principal" / "components" / "ui.tsx"

SENTENCE = 'Create a staff record - turn on "Enable login" to email them credentials.'


def test_the_page_carries_the_subtitle_the_case_reads() -> None:
    assert SENTENCE in ADD_EMPLOYEE.read_text(), (
        "Add Employee no longer says what the form is for"
    )


def test_the_subtitle_is_rendered_and_not_merely_present() -> None:
    """A bare PageTitle renders nothing in-page, which is how the line went missing."""
    source = ADD_EMPLOYEE.read_text()
    assert '<PageHeader title="Add Staff" subtitle=' in source, (
        "the heading has to come from PageHeader, which renders the subtitle; "
        "PageTitle alone only names the top bar and drops the description"
    )
    assert "<PageTitle>" not in source, (
        "PageTitle is back in the page body, where it renders nothing"
    )


def test_the_login_tick_is_named_the_way_the_subtitle_refers_to_it() -> None:
    source = ADD_EMPLOYEE.read_text()
    tick = re.search(r'checked=\{v\.enableLogin\}.*?/>\s*([^<\n]+)', source, re.S)
    assert tick, "the enable-login checkbox is gone"
    assert tick.group(1).strip() == "Enable login", (
        "the tick the subtitle points at is labelled "
        f"{tick.group(1).strip()!r}, not 'Enable login'"
    )


def test_the_other_login_tick_is_untouched() -> None:
    """Send Email is the case's other ticked box and is not what this fixes."""
    source = ADD_EMPLOYEE.read_text()
    assert "checked={v.sendInvite}" in source
    assert "Send Email" in source


def test_page_header_still_renders_a_subtitle_it_is_given() -> None:
    """Without this the prop is accepted and silently dropped (the #52 fix)."""
    source = UI.read_text()
    assert "subtitle?: string;" in source
    assert '{subtitle && <p className="mb-4 text-sm text-slate-500">{subtitle}</p>}' in source
