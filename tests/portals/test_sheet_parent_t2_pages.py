"""Parent portal bug-sheet rows (TEST 2 and the BUG-0xx list) fixed in the
website: source checks, no running portal needed. The backend halves are in
backend/erp-service/tests/test_sheet_parent_t2_pages.py.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGES = WEB / "app" / "(parent)" / "parent" / "(app)"
PARENT = WEB / "portals" / "parent"
NAV = PARENT / "lib" / "nav-groups.ts"


def _read(p: pathlib.Path) -> str:
    return p.read_text()


def _group_label(key: str) -> str:
    m = re.search(r'\{ key: "%s", label: "([^"]+)"' % key, _read(NAV))
    assert m, key
    return m.group(1)


def test_sheet_parent_t2_08_portfolio_is_named_portfolio_and_assessment():
    assert _group_label("portfolio") == "Portfolio & Assessment"
    page = _read(PAGES / "portfolio" / "page.tsx")
    assert page.count('title="Portfolio & Assessment"') == 2  # the page and its load-failed state


def test_sheet_parent_t2_10_documents_is_named_documents_and_certificates():
    assert _group_label("documents") == "Documents & Certificates"
    page = _read(PAGES / "documents" / "page.tsx")
    assert page.count('<PageHeader title="Documents & Certificates"') == 3
    assert '<PageHeader title="Documents"' not in page


def test_sheet_parent_t2_11_attendance_is_a_month_calendar_with_clickable_days():
    page = _read(PAGES / "attendance" / "page.tsx")
    assert "<AttendanceMonthGrid" in page
    grid = page[page.index("function AttendanceMonthGrid"):page.index("function SubjectAttendance")]
    assert "grid-cols-7" in grid  # a week per row
    assert "onClick={() => setPicked(iso)}" in grid  # a day opens its periods
    for status in ("present", "late", "absent", "holiday", "not_marked"):
        assert re.search(rf"\b{status}: \"border-", page), status  # each status has its colour
    assert "day.periods" in grid and "p.subject" in grid  # period / subject-wise detail
    assert "day.extra" in grid and "day.holiday" in grid  # nothing the list showed is lost
    # The old flat list of days is gone.
    assert "{m.days.map((d) => {" not in page


def test_sheet_parent_bug_028_assignment_grades_read_every_store_and_say_they_stand_apart():
    panel = _read(PARENT / "components" / "ReportCardPanel.tsx")
    card = panel[panel.index("export function AssignmentGrades"):]
    assert "api.childAssignmentGrades(childId)" in card
    assert ".filter((t) => (t.grade ?? \"\").trim())" not in card  # no longer only typed grades
    assert "summary?.average_percent" in card and "summary?.graded" in card
    assert "not part of the exam Overall" in card
    api = _read(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert "/assignment-grades`" in api


def test_sheet_parent_bug_098_academic_calendar_entries_link_where_they_live():
    page = _read(PAGES / "academic-calendar" / "page.tsx")
    assert 'import Link from "@parent/link";' in page
    assert re.search(r'exam: "/exams", ptm: "/meetings"', page)
    # Round 6 passes the entry too, so a holiday or event opens its details.
    assert "wrapEntry={(e, node) => <EntryLink source={e.source} entry={e} onOpen={setOpen}>{node}</EntryLink>}" in page
    assert page.count("<EntryLink source={e.source}") == 3  # the grid, this month, and coming up
    grid = _read(ERP / "packages" / "shared-ui" / "src" / "holiday-calendar.tsx")
    assert "wrapEntry?: (entry: T, node: ReactNode) => ReactNode;" in grid


def test_sheet_parent_bug_110_principal_can_revoke_an_issued_certificate():
    page = _read(WEB / "app" / "(principal)" / "app" / "(app)" / "certificates" / "page.tsx")
    assert "api.revokeCertificate(cert.id, reason)" in page
    assert '(r.status === "issued" || r.status === "verified") && (' in page
    assert "<RevokeCertificateModal" in page
    assert 'revoked: "Revoked"' in page
    api = _read(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert "/api/erp/certificates/${id}/revoke`" in api


def test_sheet_parent_bug_117_ask_the_office_opens_a_conversation_with_the_office():
    # Profile is a tab of Account now (Parent TEST 2 BUG-07); the link lives there.
    account = _read(PAGES / "account" / "page.tsx")
    assert "<AskOfficeLink />" in account
    assert '<Link href="/messages" ' not in account
    link = _read(PARENT / "components" / "AskOfficeLink.tsx")
    assert "/messages?to=${encodeURIComponent(office.user_id)}" in link
    assert "The school has no office or principal you can message here yet." in link
    pick = _read(PARENT / "lib" / "office-contact.ts")
    assert "office" in pick and "principal" in pick
    # Messages already opens a conversation from ?to= (the Teachers page uses it).
    # (The page may be a wrapper round the shared Messages component.)
    shared = WEB / "components" / "messages" / "Messages.tsx"
    messages = _read(PAGES / "messages" / "page.tsx") + (_read(shared) if shared.exists() else "")
    assert 'get("to")' in messages


def test_sheet_parent_bug_106_documents_rows_download_and_print_a_certificate():
    page = _read(PAGES / "documents" / "page.tsx")
    assert 'certAction(r.cert!, "download")' in page
    assert 'certAction(r.cert!, "print")' in page
    assert "saveCertificateHtml(c, doc.html)" in page and "printCertificateHtml(doc.html)" in page
    preview = _read(PARENT / "components" / "CertificatePreview.tsx")
    assert "export function saveCertificateHtml" in preview
