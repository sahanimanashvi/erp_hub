"""PP-137: a teacher records how a meeting went, and the family sees it.

T1 clicked Done on 'QA PTM Online Now': it was completed on the click with no
field for an outcome, and the row had no way to add one afterwards, so 'Improve
reading' could not be recorded and P1's Past list showed no 'Outcome:' line. The
completed meeting also kept its Join button. (The cancel reason was added by
#765; the parent's Join on a finished meeting goes with PP-134.) The server has
always taken `outcome` on the PATCH; the teacher's page never sent it.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
STAFF = WEB / "app" / "(staff)" / "staff" / "(app)" / "meetings" / "page.tsx"
PARENT = WEB / "app" / "(parent)" / "parent" / "(app)" / "meetings" / "page.tsx"


def test_pp_137_done_asks_for_the_outcome_before_completing():
    page = STAFF.read_text()
    assert 'update.mutate({ id: m.id, body: { status: "completed" } })' not in page  # completed on the click
    assert "setCompleting(m)" in page and 'confirmLabel={completing.status === "completed" ? "Save outcome" : "Mark completed"}' in page
    assert '{ status: "completed", ...(text ? { outcome: text } : {}) }' in page


def test_pp_137_a_held_meeting_can_be_given_its_outcome_later():
    page = STAFF.read_text()
    assert '{m.status === "completed" && (' in page and "setOutcome(m.outcome ??" in page
    assert '? { outcome: text }' in page


def test_pp_137_a_held_meeting_offers_no_join():
    assert 'if (m.status !== "scheduled") return null;' in STAFF.read_text()


def test_pp_137_the_family_sees_the_outcome_and_the_reason():
    page = PARENT.read_text()
    assert 'm.status === "completed" && m.outcome' in page and "Outcome: {m.outcome}" in page
    assert 'm.status === "cancelled" && m.cancelled_reason' in page
