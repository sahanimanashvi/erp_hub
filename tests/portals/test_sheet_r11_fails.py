"""Bug sheet round 11 (Principal Portal), the rows TEST 3 failed or added.

BUG-02: the Upload Student session picker marks the current session "(current)".
BUG-03: a Horizontal ID card keeps the picked template's design, and the print
        sheet no longer says "using the default design" over the picked one.
BUG-06: Add Employee has a Role picker; the role picked decides the access.
BUG-28: Schedule Online Class's date and time boxes match the selects beside them.
BUG-164: the staff, student and parent sidebars show the school's logo.
BUG-165: the Edit Employee form offers the school's own departments/designations.
BUG-166: the wheel scrolls the Print ID Cards sheet over the cards too.
There is no JS test runner in this frontend, so these read the source.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
PORTALS = WEB / "portals"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_bug_02_upload_student_session_says_current() -> None:
    src = read(APP / "students" / "upload" / "page.tsx")
    assert 'import { useSessionLabel } from "@principal/lib/academics";' in src
    assert "const sessionLabelOf = useSessionLabel();" in src
    assert "options={years.map((y) => y.name)} labelOf={sessionLabelOf}" in src
    assert "{labelOf ? labelOf(o) : o}</option>" in src


def test_bug_03_landscape_card_keeps_the_template_design() -> None:
    src = read(ERP / "packages" / "shared-ui" / "src" / "id-card.tsx")
    body = src.split("function IdCardLandscape", 1)[1].split("/** Print-ready sheet", 1)[0]
    # Every template had the one gradient band; each now draws its own mark.
    for mark in ('theme === "modern"', 'theme === "curve"', 'theme === "corner"', 'theme === "wave"', 'theme === "band"'):
        assert mark in body, mark
    assert "borderBottomLeftRadius" in body  # Curve's rounded header
    assert 'clipPath: "polygon(0 0, 100% 0, 0 100%)"' in body  # Corner's triangle
    page = read(APP / "students" / "id-print" / "page.tsx")
    seg = page.split("<PrintIdCardsModal", 1)[1].split("/>", 1)[0]
    # The picked template is the design: no 'default design' banner. Only the
    # first tile with nothing saved in Setup is the default (sheet round 12, BUG-03).
    assert 'hasTemplate={template !== "saved" || hasSaved}' in seg
    assert "options={cardOptions}" in seg


def test_bug_06_add_employee_has_a_role_picker() -> None:
    form = read(APP / "staff" / "AddTeacherForm.tsx")
    add = read(APP / "staff" / "add" / "page.tsx")
    assert "export function accessForRole(role: string)" in form
    assert "export function loginRoleFor(role: string)" in form
    assert "<Lbl req>Select Role</Lbl>" in add
    assert "options={ROLES}" in add
    assert 'if (!v.role.trim()) return setErr("Select a role.");' in add
    assert "const f = { ...v, ...accessForRole(v.role) };" in add
    # The roles map onto the logins tenancy grants staff.
    roles = re.search(r"export const ROLES = \[(.*?)\];", form).group(1)
    assert {"Teacher", "Accountant", "HR"} <= {r.strip().strip('"') for r in roles.split(",")}
    assert '"teacher" | "accountant" | "hr" | "staff"' in form


def test_bug_28_date_and_time_match_the_selects() -> None:
    src = read(APP / "online-class" / "add" / "page.tsx")
    assert 'const pickerInp = "h-[42px] [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-40";' in src
    assert src.count("${pickerInp}") == 2  # the date box and TimeField (start + end)


def test_bug_164_portal_sidebars_show_the_school_logo() -> None:
    mark = read(WEB / "components" / "layout" / "SchoolMark.tsx")
    assert "api.schoolBranding()" in mark
    assert 'export const SKOLAR_MARK = "/skolarbot-mark-portal.png";' in mark
    for portal, label in (("staff", "Staff"), ("student", "Student Portal"), ("parent", "Parent Portal")):
        src = read(PORTALS / portal / "components" / "shell" / "Sidebar.tsx")
        assert f'<SchoolMark portal="{label}" schoolName={{activeSchool?.school_name}} />' in src, portal
        assert 'src="/skolarbot-mark-portal.png"' not in src, portal
    api = read(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert '"/api/erp/school-branding"' in api
    setup = read(ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "setup.py")
    route = setup.split('@router.get("/school-branding")', 1)[1].split("@router.", 1)[0]
    assert "Depends(current_principal)" in route  # a student or parent has no ERP_READ
    assert "SchoolSetting.school_id == active_school_id(principal)" in route
    assert '"logo_url"' in route and "classTiming" not in route


def test_bug_165_edit_employee_reads_the_department_master() -> None:
    form = read(APP / "staff" / "AddTeacherForm.tsx")
    assert "const DEPARTMENT_NAMES = useDepartmentNames();" in form
    assert 'options={DEPARTMENT_NAMES} placeholder="Select department"' in form
    assert 'options={DESIGNATION_NAMES} placeholder="Select designation"' in form
    masters = read(PORTALS / "principal" / "lib" / "staff-masters.ts")
    # The masters no longer import the form, so the form can import them.
    assert "AddTeacherForm" not in masters.split("export function", 1)[0].split("*/", 1)[-1]
    assert 'api.moduleRecords("departments")' in masters


def test_bug_166_clipping_boxes_pass_the_wheel_on_in_a_dialog() -> None:
    css = read(WEB / "app" / "(principal)" / "globals.css")
    assert ':where([role="dialog"] .overflow-hidden, [role="dialog"] .truncate, [role="dialog"] [class*="line-clamp-"]) {\n    overscroll-behavior: auto;' in css
    # It comes after the rule it narrows (same zero specificity: the later wins).
    assert css.index("overscroll-behavior: contain;") < css.index("overscroll-behavior: auto;")
