"""Bug sheet round 11 (Principal Portal), Communication.

BUG-156: Sms Template takes a 19-digit numeric DLT id only, has an Insert
variable picker and a Sample Sms Body made from the body.
BUG-157: Notice Display To ticks several groups (with Select all) into ONE notice.
BUG-158: Employee Communication will not send an e-mail / SMS with no provider.
BUG-162: a newsletter rings the bell and is readable on the teacher, parent and
student portals.
BUG-163: an event says which portals get it.
Server halves: comm-service/tests/test_sheet_r11_comm.py and
erp-service/tests/test_sheet_r11_comm.py.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
PORTAL = WEB / "portals" / "principal"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_bug156_sms_template_dlt_variables_and_sample() -> None:
    page = _r(APP / "configuration" / "sms-template" / "page.tsx")
    assert "const DLT_DIGITS = 19;" in page
    assert 'setDlt(e.target.value.replace(/\\D/g, "").slice(0, DLT_DIGITS))' in page
    assert "const badDlt = dltProblem(dlt);" in page
    assert 'data-testid="sms-variables"' in page and "insertVariable(v.key)" in page
    assert "const sampleBody = samplePreview(smsBody);" in page and 'data-testid="sms-sample"' in page
    # Earlier rounds' rules stay.
    assert "<Lbl req>Sms Body</Lbl>" in page and "There is already a template called" in page
    lib = _r(PORTAL / "lib" / "communication.ts")
    assert "export function unfilledVariables(" in lib
    for screen in ("student", "employee"):
        assert "unfilledVariables(" in _r(APP / "communication" / screen / "page.tsx"), screen


def test_bug157_notice_display_to_is_one_notice_for_several_groups() -> None:
    page = _r(APP / "communication" / "notice-board" / "page.tsx")
    assert "function AudiencePicker(" in page and 'label="Select all"' in page
    assert "<AudiencePicker value={groups} onChange={setGroups} />" in page
    assert "...audienceFor(groups)," in page
    # All three groups is the school-wide notice; fewer is one role list.
    assert 'return { audience_type: "school" };' in page and '.join(",") };' in page
    for portal in ("(student)/student", "(parent)/parent"):
        assert '.split(",").map((r) => `${r.trim()}s`)' in _r(WEB / "app" / portal / "(app)" / "announcements" / "page.tsx")


def test_bug158_employee_communication_will_not_pretend_to_send() -> None:
    page = _r(APP / "communication" / "employee" / "page.tsx")
    assert "const blocked = !ready.loading && !ready.configured;" in page
    assert "disabled={outbound.send.isPending || blocked}" in page
    assert "require_channel: true," in page
    assert 'data-testid="provider-missing"' in page and "notify(sendResultText(sent))" in page


def test_bug162_newsletter_reaches_the_portals() -> None:
    for portal, nav in (
        ("student", WEB / "portals" / "student" / "components" / "shell" / "Sidebar.tsx"),
        ("parent", WEB / "portals" / "parent" / "lib" / "nav-groups.ts"),
        ("staff", WEB / "portals" / "staff" / "lib" / "nav.ts"),
    ):
        group = {"student": "(student)/student", "parent": "(parent)/parent", "staff": "(staff)/staff"}[portal]
        page = _r(WEB / "app" / group / "(app)" / "newsletters" / "page.tsx")
        assert "api.newsletters()" in page and "<NewsletterFeed" in page, portal
        assert 'href: "/newsletters"' in _r(nav), portal
        assert 'newsletter: "/newsletters",' in _r(WEB / "portals" / portal / "components" / "shell" / "Topbar.tsx"), portal


def test_bug163_event_has_an_audience() -> None:
    page = _r(APP / "events" / "page.tsx")
    assert '"key": "audience"' in page and '"type": "checks"' in page
    assert '"options": ["Students", "Teachers & staff", "Parents"]' in page
    rm = _r(PORTAL / "components" / "RecordsModule.tsx")
    assert 'f.type === "checks"' in rm and "function ChecksInput(" in rm
    for portal in ("student", "parent", "staff"):
        assert "  event: " in _r(WEB / "portals" / portal / "components" / "shell" / "Topbar.tsx"), portal
