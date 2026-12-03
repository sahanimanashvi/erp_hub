"""Bug sheet round 9 (Principal Portal), the student forms and session pickers.

BUG-01: a pincode that is not in the chosen state - or not a pincode at all - is
refused on Add Student (the Students page modal) and on Start Admission, which is
titled "Add Student". It is looked up with the same India Post lookup the enquiry
form uses; a pincode in another district of the right state only warns, because
India Post names the district, not the town.

BUG-02: every session picker marks the school's current session "(current)".
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
CHECK = WEB / "portals" / "principal" / "lib" / "pincode-check.tsx"
ACADEMICS = WEB / "portals" / "principal" / "lib" / "academics.ts"


def test_pincode_check_blocks_a_wrong_state_and_only_warns_on_the_city() -> None:
    src = CHECK.read_text(encoding="utf-8")
    assert "api.pincode(pin)" in src
    assert re.search(r'not \$\{picked\}\. Correct the pincode or the state\.`, blocks: true', src)
    assert re.search(r'not \$\{city\.trim\(\)\}\. Check the city\.`, blocks: false', src)
    assert re.search(r"does not exist\. Check the number\.`, blocks: true", src)
    # The directory being down never stops an admission.
    assert '"Could not check the pincode just now.", blocks: false' in src


def test_both_add_student_forms_refuse_a_blocking_pincode() -> None:
    modal = (APP / "students" / "page.tsx").read_text(encoding="utf-8")
    start = (APP / "admissions" / "start" / "page.tsx").read_text(encoding="utf-8")
    for src in (modal, start):
        assert "usePincodeCheck(f.pincode, f.state, f.city)" in src
        assert "<PinNote check={pinCheck} />" in src
        assert 'e.target.value.replace(/\\D/g, "").slice(0, 6)' in src
    assert "if (pinCheck.blocks) return setErr(pinCheck.text);" in start
    # An untouched pincode on an old record does not block an unrelated edit.
    assert 'if (pinCheck.blocks && (f.pincode.trim() !== opened.pincode.trim() || f.state !== opened.state)) return fail(pinCheck.text, "pincode");' in modal


def test_session_name_pickers_label_the_current_session() -> None:
    lib = ACADEMICS.read_text(encoding="utf-8")
    assert "`${name} (current)`" in lib
    users = [p for p in APP.rglob("*.tsx") if "useSessionNames()" in p.read_text(encoding="utf-8")]
    users.append(WEB / "portals" / "principal" / "components" / "FeeStudentForm.tsx")
    # Daily Diary picks a session by id (its classes follow it) and labels it
    # with useSessionLabel() (sheet round 11, BUG-159).
    users.append(APP / "communication" / "daily-diary" / "page.tsx")
    assert len(users) >= 19
    for p in users:
        src = p.read_text(encoding="utf-8")
        assert "useSessionOptions()" in src or "useSessionLabel()" in src, p
        assert "options={opts(SESSIONS)}" not in src, p
        assert "options={SESSIONS.map((s) => ({ value: s, label: s }))}" not in src, p
        if "options={SESSIONS}" in src:
            assert "options={SESSIONS} labelOf={sessionLabelOf}" in src, p


def test_id_based_session_pickers_label_the_current_session() -> None:
    for rel in (
        "fees/class-fee-structure/page.tsx", "academics/page.tsx", "academics/class-details/page.tsx",
        "academics/subject/page.tsx", "academics/class/page.tsx", "courses/page.tsx",
        "exam-management/hall-ticket/page.tsx", "homework/download-report/page.tsx", "homework/update-report/page.tsx",
        "homework/create/page.tsx", "online-class/add/page.tsx",
    ):
        src = (APP / rel).read_text(encoding="utf-8")
        assert "(current)" in src, rel
        assert '" (active)"' not in src, rel
    # The study document form moved into a component (round 9, BUG-25).
    for src in ((WEB / "portals" / "principal" / "components" / "StudyDocumentForm.tsx").read_text(encoding="utf-8"),):
        assert "(current)" in src, rel
        assert '" (active)"' not in src, rel


def test_id_print_orientation_logo_and_type_reach_the_tiles_and_the_print() -> None:
    """BUG-03: Horizontal, Remove Logo and ID Type (Transport) changed nothing that printed."""
    card = (ERP / "packages" / "shared-ui" / "src" / "id-card.tsx").read_text(encoding="utf-8")
    assert "export interface IdCardOptions" in card
    assert 'if (options?.orientation === "horizontal") return <IdCardLandscape' in card
    assert '<IdCardView template={template} data={c} side="front" options={options} />' in card
    assert '<IdCardView template={template} data={c} side="back" options={options} />' in card
    assert "{!hideLogo && <ShieldLogo" in card
    for rel, extra in (("students/id-print/page.tsx", "title: ID_TYPE_TITLES[idType]"), ("staff/id-print/page.tsx", "hideLogo: removeLogo")):
        src = (APP / rel).read_text(encoding="utf-8")
        assert extra in src, rel
        assert src.count("options={cardOptions}") == 2, rel  # the tiles and the print modal
    assert 'Transport: "Transport ID Card"' in (APP / "students" / "id-print" / "page.tsx").read_text(encoding="utf-8")
