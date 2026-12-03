"""PP-006: signing in while the school is suspended names the school.

A parent of a suspended school was told "This account has no active role in any
school" on /login, which reads as a broken account. #1075 taught /login to say
why (blockedReason in RealLogin.tsx, from memberships/me's school_status), and
this pins it, for the plain /login path a parent takes and for /login?portal=.

There is no JS test runner in this frontend, so this reads the source as
PAI-001's does; the tester's re-test on the built site covers the behaviour.
"""

from __future__ import annotations

import pathlib

LOGIN = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "components" / "RealLogin.tsx"
).read_text(encoding="utf-8")


def _function(name: str) -> str:
    start = LOGIN.index(f"function {name}(")
    return LOGIN[start:LOGIN.index("\n}\n", start)]


def test_pp_006_a_suspended_school_is_named():
    reason = _function("blockedReason")
    # The school's own state wins over the membership's...
    assert 'closed("suspended")' in reason
    assert "m.school_status === st" in reason
    # ...and the words are the case's expected result.
    assert "`${shut.school_name} is suspended. Contact your school's administrator.`" in reason


def test_pp_006_plain_login_with_no_open_portal_says_why():
    # No usable membership: the reason comes first, "no active role" only after it.
    assert "blockedReason(memberships) ??\n" in LOGIN
    assert LOGIN.index("blockedReason(memberships) ??\n") < LOGIN.index(
        '"This account has no active role in any school.'
    )


def test_pp_006_a_requested_portal_says_why_too():
    assert "return blockedReason(memberships) ??" in _function("refusalFor")
