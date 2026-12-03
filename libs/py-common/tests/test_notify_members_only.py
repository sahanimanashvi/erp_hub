"""Security regression: a school's notice reaches the school's own people only.

notify_users sent to whatever ids its caller worked out. An id that did not
belong to the school (a login linked by mistake, or named by a request from
another school) got the school's notice on every channel: e-mail, SMS and a
push to their phone, not just a bell item they could not open.
"""
from __future__ import annotations

import asyncio
import contextlib
from types import SimpleNamespace

from skolar_common import notify

SCHOOL = "33333333-3333-3333-3333-333333333333"
MEMBER = "11111111-1111-1111-1111-111111111111"
OUTSIDER = "22222222-2222-2222-2222-222222222222"


class _DB:
    def __init__(self, members=(MEMBER,), fail=False):
        self.members = set(members)
        self.fail = fail
        self.inserted: list[dict] = []
        self.member_params: list[dict] = []

    def begin_nested(self):
        return contextlib.AsyncExitStack()

    async def execute(self, stmt, params=None):
        if stmt is notify._MEMBERS:
            self.member_params.append(params)
            if self.fail:
                raise RuntimeError("memberships unreachable")
            return SimpleNamespace(all=lambda: [SimpleNamespace(uid=u) for u in params["ids"]
                                                if u in self.members])
        if stmt is notify._INSERT:
            self.inserted.extend(params)
        return SimpleNamespace(all=lambda: [])


def _send(db, ids, **kw):
    return asyncio.run(notify.notify_users(db, school_id=SCHOOL, user_ids=ids, kind="message",
                                           title="t", email_sms=False, **kw))


def test_an_outsider_is_dropped_and_the_member_still_notified() -> None:
    db = _DB()
    assert _send(db, [MEMBER, OUTSIDER]) == 1
    assert [r["uid"] for r in db.inserted] == [MEMBER]


def test_the_check_is_for_this_school() -> None:
    db = _DB()
    _send(db, [MEMBER])
    assert db.member_params == [{"sid": SCHOOL, "ids": [MEMBER]}]


def test_only_outsiders_means_nothing_is_sent() -> None:
    db = _DB()
    assert _send(db, [OUTSIDER]) == 0
    assert db.inserted == []


def test_an_unreadable_membership_list_sends_nothing() -> None:
    db = _DB(fail=True)
    assert _send(db, [MEMBER]) == 0
    assert db.inserted == []


def test_push_and_other_channels_only_see_members(monkeypatch) -> None:
    from skolar_common import channels, push

    pushed: list[list[str]] = []

    async def fake_send(db, *, user_ids, **kw):
        pushed.append(list(user_ids))
        return len(user_ids)

    monkeypatch.setattr(channels, "push_enabled", lambda: True)
    monkeypatch.setattr(push, "send", fake_send)
    _send(_DB(), [MEMBER, OUTSIDER])
    assert pushed == [[MEMBER]]


def test_ids_are_compared_in_one_form_and_junk_is_skipped() -> None:
    db = _DB()
    assert _send(db, [MEMBER.upper(), "not-a-uuid", None], exclude=None) == 1
    assert [r["uid"] for r in db.inserted] == [MEMBER]
    db = _DB()
    assert _send(db, [MEMBER], exclude=MEMBER.upper()) == 0
