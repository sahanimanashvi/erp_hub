"""TCH-099: the Messages screen's own text carries no emoji.

The empty states were all correct — "No conversations yet." with "Start one",
"Select a conversation, or start a new one." in the right pane, and "No
contacts found." for a search that matches nobody. What failed was the case's
SUSPECT note: the page's subtitle read

    Direct 1:1 conversations. New messages ring the 🔔 bell.

and an empty thread read "No messages yet. Say hello 👋". The product rule is
"No emojis in UI — use the SVG icons in each app's lib/icons.jsx".

The subtitle now names where the bell is, which tells a teacher more than a
picture of one did.

The check is over the whole staff portal, not just this page, because an emoji
is something that gets pasted into copy rather than written once. "✓" in toast
text is deliberately allowed: it is a typographic check mark, not a
pictographic emoji, and the portal uses it as a house convention in dozens of
confirmations.
"""

from __future__ import annotations

import pathlib
import re

STAFF_APP = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(staff)"
)
MESSAGES = STAFF_APP / "staff" / "(app)" / "messages" / "page.tsx"
# The screen the page renders, shared with the parent and student portals since
# Teacher TEST 2 BUG-021; the page keeps only its own subtitle.
SHARED = STAFF_APP.parent.parent / "components" / "messages" / "Messages.tsx"

# Pictographic ranges. Deliberately NOT including U+2713 CHECK MARK, which the
# portal uses in toast text ("Saved ✓") as a typographic mark.
EMOJI = re.compile(
    "["
    "\U0001F300-\U0001FAFF"  # symbols, pictographs, emoticons, supplemental
    "\U0001F000-\U0001F2FF"  # mahjong/dominoes/cards, enclosed alphanumerics
    "☀-⛿"          # miscellaneous symbols (☀ ☎ ⛄ …)
    "⬀-⯿"          # arrows and stars (⭐ …)
    "️"                 # variation selector-16, the emoji presentation flag
    "]"
)


def _offenders(path: pathlib.Path) -> list[str]:
    return [
        f"{path.name}:{n}: {line.strip()[:120]}"
        for n, line in enumerate(path.read_text().splitlines(), 1)
        if EMOJI.search(line)
    ]


def test_the_messages_page_has_no_emoji():
    """The failure as filed: the 🔔 in the subtitle and the 👋 in an empty thread."""
    assert _offenders(MESSAGES) == []
    assert _offenders(SHARED) == []


def test_the_subtitle_says_where_the_bell_is():
    """The replacement has to carry the same meaning, not just drop the glyph."""
    source = MESSAGES.read_text()
    assert "Direct 1:1 conversations. New messages ring the bell in the top bar." in source
    assert "ring the 🔔" not in source


def test_an_empty_thread_still_invites_a_first_message():
    source = SHARED.read_text()
    assert "No messages yet. Say hello." in source


def test_the_empty_states_the_case_checks_are_all_still_there():
    """They passed; a text edit on this page must not take one out.

    The tester could not see the first two — T1 had conversations by then — so
    these are pinned here rather than left to a browser that may not be able to
    reach the state.
    """
    source = SHARED.read_text()
    for text in (
        "No conversations yet.",
        "Start one",
        "Select a conversation, or start a new one.",
        "No contacts found.",
    ):
        assert text in source, f"the empty state {text!r} is gone"


def test_no_emoji_anywhere_else_in_the_staff_portal():
    """An emoji is pasted into copy, so one is rarely alone.

    Two more live on the Announcements page; they are a different feature with
    its own case and are reported on the issue rather than changed here, so
    this test names them instead of failing on them. Remove them from the
    allowance when that case is fixed.
    """
    known_elsewhere = {"announcements"}
    offenders = []
    for page in sorted(STAFF_APP.rglob("*.tsx")):
        if page.parent.name in known_elsewhere:
            continue
        offenders += _offenders(page)
    assert offenders == [], "\n".join(offenders)


def test_the_announcements_emoji_are_still_only_the_two_known_ones():
    """A guard on the allowance above: it must not quietly grow.

    If this fails with a bigger number, something new was pasted in; if it
    fails with a smaller one, that case has been fixed and the allowance in
    the test above should go.
    """
    page = STAFF_APP / "staff" / "(app)" / "announcements" / "page.tsx"
    assert len(_offenders(page)) == 2, _offenders(page)
