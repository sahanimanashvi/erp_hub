"""Principal BUG-319, BUG-320, BUG-323: the letterhead is held by the API."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.setting_rules import print_problem  # noqa: E402

DOC = {"enabled": True,
       "header": {"showLogo": True, "logoUrl": "", "logoLabel": "GV", "showName": True, "tagline": "", "headerLayout": "Standard"},
       "footer": {"footerText": "Computer generated.", "sealNote": ""},
       "page": {"paperSize": "A5", "orientation": "Portrait", "margins": {"top": 15, "bottom": 15, "left": 15, "right": 15}}}


def _with(part: str, **kw):
    return {**DOC, part: {**DOC[part], **kw}}


def test_a_good_letterhead_saves():
    assert print_problem(DOC) is None


@pytest.mark.parametrize("m", [{"top": -5}, {"left": 999}, {"right": "abc"}, {"bottom": 2.5}])
def test_margins_are_whole_millimetres_within_reach(m):
    doc = {**DOC, "page": {**DOC["page"], "margins": {**DOC["page"]["margins"], **m}}}
    assert print_problem(doc)


def test_a_footer_has_a_length_limit():
    assert print_problem(_with("footer", footerText="x" * 400))


def test_an_empty_header_is_refused():
    assert print_problem(_with("header", showName=False, showLogo=False))
    assert print_problem(_with("header", showName=False, logoLabel="", logoUrl=""))
    assert print_problem(_with("header", showName=False)) is None  # the initials still print


def test_a_notification_template_variable_is_not_inside_a_word():
    """Principal BUG-324, BUG-326."""
    from app.setting_rules import template_problem, templates_problem

    assert template_problem("Ple{school_name}ase pay")
    assert template_problem("Dear {student_name, pay")
    assert template_problem("{amount_due} is due.} ")
    assert template_problem("{amount_due} is outstanding for {student_name} on '{invoice_title}'.") is None
    broken = {"events": [{"key": "fee_due_reminder", "name": "Fee Due Reminder", "subject": "Fees", "emailBody": "Ple{school_name}ase"}]}
    assert templates_problem(broken)
    # An old broken event does not stop another event's edit.
    other = {"events": [*broken["events"], {"key": "holiday_notice", "subject": "Holiday", "emailBody": "Closed on {date}."}]}
    assert templates_problem(other, before=broken) is None


def test_notification_config_time_and_minutes():
    """Principal BUG-329, BUG-332."""
    from app.setting_rules import notification_config_problem

    good = {"absentTime": "11:15 AM", "attendanceOutMinutes": "60"}
    assert notification_config_problem(good) is None
    for bad in ({"absentTime": "99:99 XY"}, {"attendanceOutMinutes": "99999"}, {"attendanceOutMinutes": "2"}, {"attendanceOutMinutes": "abc"}):
        assert notification_config_problem({**good, **bad}), bad
    old = {"absentTime": "junk", "attendanceOutMinutes": "60"}
    assert notification_config_problem({**old, "feeSmsDetail": True}, before=old) is None


def test_an_old_letterhead_takes_a_colour_change():
    old = _with("footer", footerText="x" * 400)
    assert print_problem(_with("header", lineColor="#ff0000") | {"footer": old["footer"]}, before=old) is None
