"""ADM-142: the Invitees page says what the list is for.

Adding an invitee worked - the row showed Name, Event, Contact and RSVP
"Invited", and the KPI moved to 1 - but the subtitle the case reads, "Manage
event invitees and guest lists.", was not on the page.

Same regression as ADM-008 (#52), one page further on: RecordsModule renders its
heading through PageHeader, and when PageHeader lost its `subtitle` every
list-style screen in the portal lost the line under its title. #52 gave
RecordsModule the prop back; this passes it on Invitees.
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
INVITEES = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "invitees" / "page.tsx"
RECORDS_MODULE = WEBSITE / "portals" / "principal" / "components" / "RecordsModule.tsx"


def test_the_page_passes_the_subtitle_the_case_reads() -> None:
    assert 'subtitle="Manage event invitees and guest lists."' in INVITEES.read_text()


def test_the_title_is_still_what_the_case_reads() -> None:
    assert 'title="Event Invitations"' in INVITEES.read_text()
    assert 'addLabel="Add Invitee"' in INVITEES.read_text()


def test_records_module_still_renders_a_subtitle_it_is_given() -> None:
    """Without this the prop is accepted and silently dropped (the #52 fix)."""
    source = RECORDS_MODULE.read_text()
    assert "subtitle?: string;" in source
    assert "<PageHeader title={title} subtitle={subtitle} />" in source
