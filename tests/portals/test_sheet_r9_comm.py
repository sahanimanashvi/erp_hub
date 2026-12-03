"""Bug sheet round 9 (Principal Portal), Communication and Home.

BUG-42/44/51: Student and Employee Communication say what an e-mail / SMS send
really did (the provider's words, kept under Send), warn before sending when no
provider is set up, and each screen's log lists its own sends only. The server
half (addresses from the records, not the logins) is
comm-service/tests/test_sheet_r9_outbound_contacts.py.
BUG-43: Setup - e-mail templates can be edited; SMS template names and system
templates (one per event) cannot be duplicated; Sms Body is marked required.
BUG-49: Student App Communication is no longer a menu item (Bell / App only on
Student Communication sends the same).
BUG-50: WhatsApp says it is not connected and Send waits for a provider.
BUG-52: the Communication Reports menu items (SMS / WhatsApp Usage) are gone.
BUG-53: Gallery has no "No. of Photos"; the photo is required.
BUG-54: the dashboard's Exam Performance card shows marked assessments as bars
with their averages, and says when none is marked.
BUG-55: Early Warning has filters, and its list scrolls inside the card.
BUG-56: the Audit Log list scrolls inside its card.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
PORTAL = WEB / "portals" / "principal"
COMP = PORTAL / "components"
SIDEBAR = COMP / "shell" / "Sidebar.tsx"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _nav() -> str:
    s = _r(SIDEBAR)
    return s[s.index("export const NAV: NavModule[]"):s.index("export const reportCategories")]


def _tab_of() -> str:
    s = _r(SIDEBAR)
    return s[s.index("const NAV_TAB_OF"):s.index("export const NAV: NavModule[]")]


def test_bug42_44_51_send_screens_show_what_the_provider_did() -> None:
    lib = _r(PORTAL / "lib" / "communication.ts")
    assert "export function sendResultText(" in lib and "export function useChannelReady(" in lib
    assert "provider_detail" in lib
    log = _r(COMP / "SendLog.tsx")
    assert "export function SendOutcome(" in log and 'data-testid="send-outcome"' in log
    assert ">In app</th>" in log and ">Delivered</th>" not in log
    for screen in ("student", "employee"):
        page = _r(APP / "communication" / screen / "page.tsx")
        assert "notify(sendResultText(sent))" in page, screen
        assert "<SendOutcome m={result} />" in page, screen
        assert 'data-testid="provider-missing"' in page, screen
        assert "Sent to ${sent.delivered_count}" not in page, screen


def test_bug51_each_screen_lists_its_own_sends() -> None:
    lib = _r(PORTAL / "lib" / "communication.ts")
    assert 'who?: "students" | "staff"' in lib and "isStaffSend(m) === (who === \"staff\")" in lib
    assert 'range, "staff")' in _r(APP / "communication" / "employee" / "page.tsx")
    assert 'range, "students")' in _r(APP / "communication" / "student" / "page.tsx")


def test_bug42_audience_notes_no_longer_say_logins_only() -> None:
    aud = _r(COMP / "SendAudience.tsx")
    assert "People without a login are not reached" not in aud
    assert "Employees without a login are not reached" not in aud
    assert "E-mail and SMS go to the e-mail and mobile" in aud


def test_bug43_email_templates_can_be_edited() -> None:
    page = _r(APP / "configuration" / "email-template" / "page.tsx")
    assert "function edit(r: EmailRowData & { id: string })" in page
    assert "await store.update({ id: editing" in page
    assert 'aria-label="Edit"' in page and '{editing ? "Update" : "Submit"}' in page
    # The name check leaves the template being edited out of "already exists".
    assert "rows.filter((r) => r.id !== editing)" in page


def test_bug43_sms_templates_are_one_per_name_and_body_is_required() -> None:
    sms = _r(APP / "configuration" / "sms-template" / "page.tsx")
    assert "<Lbl req>Sms Body</Lbl>" in sms
    assert "There is already a template called" in sms
    sys_ = _r(APP / "configuration" / "system-sms-template" / "page.tsx")
    assert "already has a template. Edit that one instead." in sys_
    assert "SYSTEM_NAMES.filter((n) => n === name ||" in sys_


def test_bug49_52_menu_items_removed_and_old_addresses_light_a_neighbour() -> None:
    nav = _nav()
    for href in ("/communication/student-app", "/configuration/sms-balance", "/configuration/whatsapp-balance"):
        assert f'href: "{href}"' not in nav, href
    assert 'stage: "Reports" },' not in nav[nav.index('label: "Communication"'):nav.index('label: "Front Office"')]
    tab_of = _tab_of()
    assert '"/communication/student-app": "/communication/student"' in tab_of
    assert '"/configuration/sms-balance": "/communication/student"' in tab_of
    assert '"/configuration/whatsapp-balance": "/communication/whatsapp"' in tab_of
    # The pages still open for an old bookmark.
    for page in ("communication/student-app", "configuration/sms-balance", "configuration/whatsapp-balance"):
        assert (APP / page / "page.tsx").exists(), page


def test_bug50_whatsapp_send_waits_for_a_provider() -> None:
    page = _r(APP / "communication" / "whatsapp" / "page.tsx")
    assert 'data-testid="whatsapp-not-connected"' in page
    assert "disabled={outbound.send.isPending || !connected}" in page
    assert 'if (!connected) return notify(' in page
    assert '<Link href="/communication/student"' in page


def test_bug53_gallery_has_no_photo_count_and_needs_a_photo() -> None:
    page = _r(APP / "gallery" / "page.tsx")
    assert "No. of Photos" not in page and '"photos"' not in page
    image = page[page.index('"key": "image"'):]
    assert '"required": true' in image[:image.index("}")]


def test_bug54_exam_performance_shows_marked_assessments_with_numbers() -> None:
    page = _r(APP / "dashboard" / "page.tsx")
    assert "const graded = exams.filter((e) => e.results > 0);" in page
    assert 'data-testid="exam-perf-bars"' in page and 'data-testid="exam-perf-numbers"' in page
    assert "none marked yet." in page
    assert "<polyline" not in page


def test_bug55_early_warning_filters_and_scroll() -> None:
    page = _r(APP / "early-warning" / "page.tsx")
    assert "api.earlyWarningLive(" in page and "api.earlyWarning(" not in page
    assert "<FilterBar active={activeFilters} onClear={clearFilters}>" in page
    for label in ('label="Risk"', 'label="Class"', 'label="Reason"'):
        assert label in page, label
    assert "<FilterSearch" in page
    assert 'className="max-h-[70vh] overflow-auto"' in page
    assert '<thead className="sticky top-0 z-10 bg-white">' in page


def test_bug56_audit_log_scrolls_in_its_card() -> None:
    page = _r(APP / "audit" / "page.tsx")
    assert 'className="max-h-[70vh] divide-y divide-slate-100 overflow-auto"' in page
