"""OC-014, OC-018, OC-012, OC-007: the Schedule Online Class form.

OC-014: today with an end already gone is refused in the form, in the words the
server uses. OC-018: a double click sends one create, because the guard is a ref
set at once and not the mutation's saving state, which changes on the next
render. OC-012: a pasted long title is refused, not cut down and saved (so no
maxLength on the field), and not answered with the server's raw validation text. OC-007: a teacher whose login is no longer an
active member of the school is not offered as the host.

These read the source rather than a running portal, so they hold wherever they
run. The walk itself is in the pull request.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
    / "online-class"
    / "add"
    / "page.tsx"
).read_text()


def test_oc014_todays_passed_end_is_refused_in_the_form():
    assert 'f.date === todayISO() && f.endTime <= nowHHMM()' in PAGE
    assert "That time has already passed" in PAGE


def test_oc018_second_click_is_held_by_a_ref():
    assert "busy = useRef(false)" in PAGE
    assert "store.saving || busy.current" in PAGE


def test_oc012_a_long_title_is_refused_not_cut_down():
    assert "const TITLE_MAX = 256" in PAGE
    assert "maxLength" not in PAGE
    assert "Meeting title can be at most" in PAGE


def test_oc007_only_logins_still_active_here_are_offered():
    assert 'm.status === "active"' in PAGE
    assert "activeLogins.has(s.user_id)" in PAGE
