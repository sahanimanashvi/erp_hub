"""PP-056: a parent who turns School announcements off gets none on the bell.

P1 turned "School announcements" off for Email, SMS and In-App on /parent/settings;
the principal published a school-wide notice and within seconds it was on P1's
bell (unread 3 -> 4). The switches were saved to user_preferences and nothing
read them. notify_users now does, per channel.
"""

from __future__ import annotations

import asyncio
import contextlib
from types import SimpleNamespace

from skolar_common import channels, notify

P1, P2 = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
SCHOOL = "33333333-3333-3333-3333-333333333333"


class _DB:
    """P1 turned announcements off on every channel; P2 never saved a switch."""

    def __init__(self, switches=None, fail_lookup=False):
        self.switches = switches if switches is not None else {
            P1: {"notify.announcement.app": False, "notify.announcement.email": False, "notify.announcement.sms": False},
        }
        self.fail_lookup = fail_lookup
        self.inserted: list[dict] = []
        self.lookups = 0

    def begin_nested(self):
        return contextlib.AsyncExitStack()

    async def execute(self, stmt, params=None):
        if stmt is notify._SWITCHES:
            self.lookups += 1
            if self.fail_lookup:
                raise RuntimeError("user_preferences is unreachable")
            rows = []
            for uid in params["ids"]:
                doc = self.switches.get(uid)
                if doc is None:
                    continue
                val = {ch: (None if params[ch] not in doc else str(doc[params[ch]]).lower()) for ch in ("app", "email", "sms")}
                rows.append(SimpleNamespace(uid=uid, **val))
            return SimpleNamespace(all=lambda: rows)
        if stmt is notify._MEMBERS:  # both parents belong to the school
            return SimpleNamespace(all=lambda: [SimpleNamespace(uid=u) for u in params["ids"]])
        if stmt is notify._INSERT:
            self.inserted.extend(params)
        return SimpleNamespace(all=lambda: [])


def _announce(db, kind="announcement"):
    return asyncio.run(notify.notify_users(db, school_id=SCHOOL, user_ids=[P1, P2], kind=kind,
                                           title="QA PP-056 NB switch test - please ignore"))


def test_pp_056_p1_gets_no_bell_item_and_others_still_do():
    db = _DB()
    assert _announce(db) == 1
    assert [r["uid"] for r in db.inserted] == [P2]


def test_pp_056_the_switch_is_per_category():
    db = _DB()
    assert _announce(db, kind="assignment") == 2  # P1 turned off announcements, not assignments


def test_pp_056_a_kind_no_switch_names_always_goes_out():
    db = _DB()
    assert _announce(db, kind="message") == 2 and db.lookups == 0


def test_pp_056_a_switch_left_on_or_never_saved_still_notifies():
    db = _DB(switches={P1: {"notify.announcement.app": True}})
    assert _announce(db) == 2


def test_pp_056_an_unreadable_switch_fails_open():
    db = _DB(fail_lookup=True)
    assert _announce(db) == 2


def test_pp_056_email_and_sms_skip_those_who_turned_them_off(monkeypatch):
    sent = []
    monkeypatch.setattr(channels, "any_enabled", lambda: True)
    monkeypatch.setattr(channels, "email_enabled", lambda: True)
    monkeypatch.setattr(channels, "sms_enabled", lambda: True)
    monkeypatch.setattr(channels, "send_email", lambda to, s, b: sent.append(("email", to)) or True)
    monkeypatch.setattr(channels, "send_sms", lambda to, b: sent.append(("sms", to)) or True)

    async def contacts(_db, ids):
        return [(u, f"{u[:1]}@example.com", f"+9100000000{u[:1]}") for u in ids]

    monkeypatch.setattr(channels, "_contacts", contacts)
    out = asyncio.run(channels.dispatch(None, user_ids=[P1, P2], subject="s", body="b", skip_email={P1}, skip_sms={P1}))
    assert out == {"email": 1, "sms": 1}
    assert sorted(sent) == [("email", "2@example.com"), ("sms", "+91000000002")]
