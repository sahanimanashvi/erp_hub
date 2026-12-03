"""Bug sheet round 4: Messages and the notification bell, on every portal.

Parent TEST 2 BUG-02 (the bell's count stood still), BUG-03 (read ticks only
after a reload), Parent BUG-063 (no delete chat), BUG-064 (edit/delete only on
hover), Teacher TEST 2 BUG-001 (no sign of a new message), BUG-021 (the staff
page lacked the parent page's features) and BUG-022 (no list search, no dates,
no online / last seen). Source checks; the server side is in
backend/comm-service/tests/test_sheet_r4_messages_bell.py.
"""

from __future__ import annotations

import pathlib
import re

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
SHARED = WEB / "components" / "messages" / "Messages.tsx"
UNREAD = WEB / "components" / "messages" / "unread.tsx"
BELL = ERP / "packages" / "shared-ui" / "src" / "notification-bell.tsx"
API = ERP / "packages" / "shared-api" / "src"
PAGES = {
    "parent": WEB / "app" / "(parent)" / "parent" / "(app)" / "messages" / "page.tsx",
    "staff": WEB / "app" / "(staff)" / "staff" / "(app)" / "messages" / "page.tsx",
    "student": WEB / "app" / "(student)" / "student" / "(app)" / "messages" / "page.tsx",
}
PORTALS = ("parent", "staff", "student", "principal")


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


# ---- Parent TEST 2 BUG-02: the bell recounts -------------------------------------------

def test_bug_02_the_bell_recounts_when_it_may_have_moved():
    bell = _read(BELL)
    assert "export function refreshNotifications()" in bell
    for trigger in ("window.addEventListener(NOTIFICATIONS_CHANGED, recount)",
                    'window.addEventListener("focus", recount)',
                    'document.addEventListener("visibilitychange", onVisible)'):
        assert trigger in bell, trigger
    # Opening the panel recounts as well as reloading the list.
    assert "if (next) { void loadList(); void refreshCount(); }" in bell
    # After one or all are marked read, the server's count replaces the guess.
    assert bell.count("void refreshCount();\n  }") >= 2
    assert "refreshKey?: string | null;" in bell and "[refreshKey, refreshCount]" in bell


@pytest.mark.parametrize("portal", PORTALS)
def test_bug_02_every_bell_recounts_on_a_page_change(portal):
    top = _read(WEB / "portals" / portal / "components" / "shell" / "Topbar.tsx")
    assert "const pathname = usePathname();" in top and "refreshKey={pathname}" in top


def test_bug_02_messages_tells_the_bell_rather_than_a_query_it_never_had():
    src = _read(SHARED)
    assert "refreshNotifications();" in src
    # The bell is not on React Query: invalidating this key reached nothing.
    assert '"notifications-unread"' not in src
    for page in PAGES.values():
        assert '"notifications-unread"' not in _read(page)


# ---- Parent TEST 2 BUG-03: ticks follow the other side's reading -----------------------

def test_bug_03_the_open_thread_follows_read_receipts():
    src = _read(SHARED)
    thread = src[src.index('queryKey: ["msg-thread", activeId]'):src.index("const messages = useMemo")]
    assert "staleTime: 0" in thread and "refetchOnWindowFocus: true" in thread
    assert "return last && !last.read_at ? 3_000 : 8_000;" in thread
    assert 'aria-label="Read"' in src and 'aria-label="Sent"' in src


@pytest.mark.parametrize("portal", sorted(PAGES))
def test_bug_03_and_021_every_portal_renders_the_shared_screen(portal):
    page = _read(PAGES[portal])
    assert 'import { Messages } from "@/components/messages/Messages";' in page
    assert "<Messages" in page
    assert len(page.splitlines()) < 40, "the page grew its own copy of the screen again"


# ---- Parent BUG-063: delete a chat -----------------------------------------------------

def test_bug_063_delete_chat_asks_first_and_says_it_is_yours_only():
    src = _read(SHARED)
    assert 'aria-label="Delete chat"' in src and "setConfirmDeleteChat(true)" in src
    assert "Delete this chat for you?" in src and "keeps theirs" in src
    assert "api.deleteConversation(id)" in src
    endpoints = _read(API / "endpoints.ts")
    assert re.search(r"deleteConversation: \(conversationId: string\) =>\s+apiFetch<\{ ok: boolean \}>\(`/api/comm/conversations/\$\{conversationId\}`, \{ method: \"DELETE\" \}\)", endpoints)


# ---- Parent BUG-064: edit / delete on a touch screen -----------------------------------

def test_bug_064_your_message_menu_is_always_there():
    src = _read(SHARED)
    assert "opacity-0" not in src and "group-hover" not in src
    assert 'aria-label="Message options"' in src
    # The 15-minute rule is said, not just enforced.
    assert "Messages can be edited or deleted only within 15 minutes of sending." in src
    assert "You can change this message for ${left} more minute" in src
    assert "disabled={!canChange(m)}" in src


# ---- Teacher TEST 2 BUG-001: a new message shows ---------------------------------------

def test_tch_bug_001_new_messages_line_and_per_thread_badge():
    src = _read(SHARED)
    assert "m.id === newMarker" in src and "New messages" in src
    assert 'aria-label={`${unread} unread`}' in src


@pytest.mark.parametrize("portal", ["parent", "staff", "student"])
def test_tch_bug_001_the_sidebar_counts_unread_messages(portal):
    side = _read(WEB / "portals" / portal / "components" / "shell" / "Sidebar.tsx")
    assert 'import { UnreadMessagesBadge } from "@/components/messages/unread";' in side
    assert "<UnreadMessagesBadge />" in side


def test_tch_bug_001_the_badge_is_live():
    src = _read(UNREAD)
    assert "api.messagesUnread()" in src and "refetchInterval: 30_000" in src
    assert "window.addEventListener(NOTIFICATIONS_CHANGED, refresh)" in src
    assert "qc.invalidateQueries({ queryKey: MSG_UNREAD_KEY });" in _read(SHARED)


# ---- Teacher TEST 2 BUG-021: the staff page at parity ----------------------------------

def test_tch_bug_021_sort_archive_and_the_staff_filters():
    src = _read(SHARED)
    assert 'aria-label="Sort conversations"' in src
    for label in ("Latest first", "Unread first", "Name A-Z"):
        assert label in src
    assert 'aria-label={active.archived ? "Unarchive" : "Archive"}' in src
    staff = _read(PAGES["staff"])
    for chip in ('label: "Parents"', 'label: "Students"', 'label: "Staff"'):
        assert chip in staff


# ---- Teacher TEST 2 BUG-022: search, dates, presence -----------------------------------

def test_tch_bug_022_search_over_names_and_last_messages():
    src = _read(SHARED)
    assert 'aria-label="Search conversations"' in src
    assert '[nameOf(other), roleOf(other), c.last_message ?? ""]' in src


def test_tch_bug_022_dates_on_messages_and_in_the_list():
    src = _read(SHARED)
    assert "dayLabel(m.created_at, dates)" in src  # a separator per day
    assert "listDate(c.last_message_at, dates)" in src
    assert 'if (rel === "yesterday") return "Yesterday";' in src


def test_tch_bug_022_online_and_last_seen():
    src = _read(SHARED)
    assert 'if (isOnline(seen)) return "Online";' in src
    assert "Last seen ${rel} at ${dates.time(seen)}" in src
    assert "c.other_last_seen" in src
    assert "other_last_seen?: string | null;" in _read(API / "types.ts")
    # The portals' two minutes are the server's.
    server = _read(ERP / "backend" / "comm-service" / "app" / "presence.py")
    assert "ONLINE_WINDOW = timedelta(minutes=2)" in server
    assert "const ONLINE_MS = 2 * 60 * 1000;" in src


# ---- A long thread shows its newest messages ------------------------------------------

def test_long_thread_loads_newest_and_pages_back():
    """The thread asked for the oldest 100 and nothing else, so past 100 the
    newest replies never showed. Now the newest page is polled and earlier
    pages are loaded on request with a `before` cursor."""
    src = _read(SHARED)
    assert "Load earlier messages" in src
    assert "api.conversationMessages(activeId, first.id)" in src
    assert "mergeThread(older, msgsQ.data?.items ?? [])" in src
    assert "(msgsQ.data?.meta?.total ?? 0) > messages.length" in src
    # Loading earlier ones must not yank the reader to the bottom.
    assert "}, [lastId, activeId]);" in src and "}, [messages.length, activeId]);" not in src
    endpoints = _read(API / "endpoints.ts")
    assert "conversationMessages: (conversationId: string, before?: string) =>" in endpoints
    assert "&before=${encodeURIComponent(before)}" in endpoints
    server = _read(ERP / "backend" / "comm-service" / "app" / "api" / "routes" / "messages.py")
    assert ".order_by(Message.created_at.desc(), Message.id.desc())" in server and "newest.reverse()" in server
