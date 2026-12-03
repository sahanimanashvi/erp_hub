"""PP-131: a message over the limit says so, on the parent's and the teacher's Messages.

P1 pasted 4,100 characters to QA Teacher Four and pressed Send: the server answered
422 (its limit is 4,000) and the page showed nothing, with the text still in the box
and the thread still saying "No messages yet". The student page was fixed by #787
(#174); the parent and staff pages had the same composer without it.
"""

from __future__ import annotations

import pathlib
import re

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app"
PAGES = {
    "parent": APP / "(parent)" / "parent" / "(app)" / "messages" / "page.tsx",
    "staff": APP / "(staff)" / "staff" / "(app)" / "messages" / "page.tsx",
}
SCHEMA = (ERP / "backend" / "comm-service" / "app" / "schemas.py").read_text()
# The screen itself is shared by the parent, staff and student portals since the
# round-4 bug sheet (Teacher TEST 2 BUG-021); each page passes only its own text.
SHARED = ERP / "frontend" / "website" / "components" / "messages" / "Messages.tsx"


def test_pp_131_the_limit_is_the_servers():
    # min_length went when a message could be only a file (Parent BUG-062).
    server = re.search(r"class MessageCreate\(BaseModel\):\s+body: str = Field\([^)]*max_length=(\d+)\)", SCHEMA)
    assert server and server.group(1) == "4000"


@pytest.mark.parametrize("portal", sorted(PAGES))
def test_pp_131_over_the_limit_says_so_and_does_not_send(portal):
    page = PAGES[portal].read_text() + SHARED.read_text()
    assert "const MAX_MESSAGE = 4000;" in page
    # Send is disabled while too long; "nothing to send" also counts a file.
    assert "if (tooLong) return;" in page and "disabled={nothingToSend || tooLong || send.isPending}" in page
    assert "This message is too long:" in page


@pytest.mark.parametrize("portal", sorted(PAGES))
def test_pp_131_a_failed_send_says_so(portal):
    assert "send.isError ?" in PAGES[portal].read_text() + SHARED.read_text()
