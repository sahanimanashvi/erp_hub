"""Parent bug-sheet rows re-tested as Fail in round 6 (Messages, Leave,
Calendar, Profile): source checks, no running portal needed.

- BUG-058: a teacher with no Skolar login (Science, Anjali Sharma) cannot be
  messaged - there is no account to receive it - so the parent is offered the
  school office instead, on Teachers and in Messages' empty search.
- BUG-075: a leave range over the limit is said under the dates as soon as both
  are chosen, and Send to school stays off until it is fixed.
- BUG-098: on the academic calendar a holiday or an event opens its details (it
  did nothing); the school calendar opens that day there.
- BUG-117: Ask the office starts the correction request for the parent.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGES = WEB / "app" / "(parent)" / "parent" / "(app)"
PARENT = WEB / "portals" / "parent"
MESSAGES = WEB / "components" / "messages" / "Messages.tsx"
MY_TEACHERS = ERP / "packages" / "shared-ui" / "src" / "my-teachers.tsx"


def _read(p: pathlib.Path) -> str:
    return p.read_text()


# ---- BUG-058: a teacher with no login -------------------------------------------------

def test_bug_058_teacher_without_login_offers_ask_the_office():
    view = _read(MY_TEACHERS)
    assert "relayHref?: (name: string, about: string) => string | null;" in view
    assert "> Ask the office" in view
    # Still visible in words, not only in a tooltip.
    assert '<span className="text-xs text-slate-400">Not on Skolar yet</span>' in view
    # Both the class teacher and each subject row get it.
    assert view.count("relayHref={relayHref}") == 2
    # The student portal passes nothing and keeps the plain text.
    assert 'if (!relay) return <span className="text-xs text-slate-400" title={why}>Not on Skolar yet</span>;' in view


def test_bug_058_parent_teachers_page_routes_it_to_the_office():
    page = _read(PAGES / "teachers" / "page.tsx")
    assert 'import { officeContact } from "@parent/lib/office-contact";' in page
    assert 'queryKey: ["msg-contacts"]' in page
    assert "relayHref={relayHref}" in page
    assert "Please pass this message to ${teacher} (${about})" in page
    assert re.search(r"/messages\?to=\$\{encodeURIComponent\(office\.user_id\)\}&text=", page)


def test_bug_058_messages_empty_search_offers_the_office():
    shared = _read(MESSAGES)
    assert "askInstead?: (contacts: Contact[]) => Contact | null;" in shared
    assert "const fallback = askInstead ? askInstead(contactsQ.data ?? []) : null;" in shared
    assert "onClick={() => startConv.mutate(fallback.user_id)}" in shared
    page = _read(PAGES / "messages" / "page.tsx")
    assert "askInstead={officeContact}" in page
    assert "ask the school office to pass your message on" in page


def test_bug_058_and_117_messages_starts_the_draft_from_text():
    shared = _read(MESSAGES)
    assert 'const text = params.get("text");' in shared
    assert "if (text) setDraft(text.slice(0, MAX_MESSAGE));" in shared
    # Read once, then dropped from the address with ?to=.
    assert "window.history.replaceState(window.history.state, \"\", window.location.pathname);" in shared


def test_bug_058_contacts_still_need_a_login():
    """No login, no contact: a message to nobody would be lost. The office is the
    way through (above), not a contact row that cannot receive."""
    routes = _read(ERP / "backend" / "comm-service" / "app" / "api" / "routes" / "messages.py")
    assert "FROM staff WHERE user_id IS NOT NULL AND status = 'active'" in routes


# ---- BUG-117: the request is started -----------------------------------------------------

def test_bug_117_ask_the_office_prefills_the_request():
    link = _read(PARENT / "components" / "AskOfficeLink.tsx")
    assert "&text=${encodeURIComponent(REQUEST)}" in link
    assert 'const REQUEST = "Please correct my details on the school record.' in link


# ---- BUG-075: over the limit is refused before Send ------------------------------------

def test_bug_075_dates_are_checked_live_and_send_stays_off():
    page = _read(PAGES / "leave-requests" / "page.tsx")
    assert "const dateProblem = useMemo((): string | null => {" in page
    assert "if (leaveSpan(from, to) > LEAVE_MAX_DAYS)" in page
    assert "disabled={apply.isPending || !!dateProblem}" in page
    assert 'data-testid="leave-date-problem"' in page
    # The click-time check reuses it rather than a second copy of the rule.
    assert "if (dateProblem) return dateProblem;" in page
    assert page.count("> LEAVE_MAX_DAYS") == 1
    # No 400-day clash list for a range that is refused anyway.
    assert "if (!from || !to || dateProblem) return null;" in page


def test_bug_075_the_limit_matches_the_api():
    page = _read(PAGES / "leave-requests" / "page.tsx")
    api = _read(ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "student_leave.py")
    web = re.search(r"const LEAVE_MAX_DAYS = (\d+);", page)
    srv = re.search(r"^LEAVE_MAX_DAYS = (\d+)$", api, re.M)
    assert web and srv and web.group(1) == srv.group(1)


def _leave_span(a: str, b: str) -> int:
    from datetime import date
    return (date.fromisoformat(b) - date.fromisoformat(a)).days + 1


def test_bug_075_the_testers_range_is_over_the_limit():
    # 17 Nov 2026 to 31 Dec 2027, as the tester typed it.
    assert _leave_span("2026-11-17", "2027-12-31") > 30


# ---- BUG-098: every calendar item opens something --------------------------------------

def test_bug_098_holidays_and_events_open_their_details():
    page = _read(PAGES / "academic-calendar" / "page.tsx")
    assert 'return <button type="button" onClick={() => onOpen(entry)} aria-label={`${entry.name}: details`} className={cls}>{children}</button>;' in page
    assert "function EntryDetails(" in page
    assert 'role="dialog" aria-modal="true"' in page
    assert "useModalA11y<HTMLDivElement>(onClose)" in page
    assert "{open && <EntryDetails entry={open}" in page
    # The grid, this month and coming up.
    assert page.count("entry={e} onOpen={setOpen}") == 3
    # No `if (!href) return <>{children}</>` left: nothing is inert.
    assert "return <>{children}</>" not in page


def test_bug_098_academic_calendar_opens_on_the_day_asked_for():
    page = _read(PAGES / "academic-calendar" / "page.tsx")
    assert 'new URLSearchParams(window.location.search).get("on")' in page
    assert "initialMonth={onDay ? new Date(`${onDay}T00:00:00`) : undefined}" in page
    assert "if (hit) setOpen(hit);" in page


def test_bug_098_school_calendar_items_open_that_day():
    page = _read(PAGES / "calendar" / "page.tsx")
    assert 'kind === "holiday" || kind === "event" ? `${KIND[kind].href}?on=${day}` : KIND[kind].href' in page
    assert "href={hrefFor(it.kind, key)}" in page  # the grid
    assert "href={hrefFor(u.kind, u.date)}" in page  # coming up
    assert 'exam: { label: "Exam", dot: "bg-brand-600", chip: "bg-brand-50 text-brand-700", href: "/exams" }' in page
