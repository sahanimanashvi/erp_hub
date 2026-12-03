"""The employee profile reads like the student profile (user request, 25 Nov).

Employees > click a person (and HR's View) open StaffProfileModal. It was one
long list of sections; it now has the student profile's header with the ways
out, an identity card, tabs, and on Overview four stat tiles and two panels,
built from the same blocks (portals/principal/components/ProfileBlocks.tsx).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
FORM = (WEB / "app" / "(principal)" / "app" / "(app)" / "staff" / "AddTeacherForm.tsx").read_text(encoding="utf-8")
# Shared by every portal since the teacher portal's profiles were built from them;
# portals/principal/components/ProfileBlocks.tsx re-exports this file.
BLOCKS = (WEB / "components" / "ProfileBlocks.tsx").read_text(encoding="utf-8")
MODAL = FORM[FORM.index("export function StaffProfileModal("):]


def test_blocks_match_the_student_profile() -> None:
    for name in ("Panel", "PanelHead", "IconRow", "KeyValue", "StatTile", "StatusPill", "Chip", "ProfileTile", "ProfileTabs"):
        assert f"export function {name}" in BLOCKS, name
    assert 'role="tablist"' in BLOCKS and 'role="tab"' in BLOCKS


def test_modal_has_header_identity_and_tabs() -> None:
    assert "<ArrowLeft" in MODAL and "Back" in MODAL
    assert "Print ID Card" in MODAL and "<Pencil" in MODAL
    assert "<ProfileTile name={name} photoUrl={photoUrl} />" in MODAL
    assert "<ProfileTabs tabs={tabs} value={tab} onChange={setTab} />" in MODAL
    for key in ("overview", "personal", "academic", "access", "payroll", "salary", "documents"):
        assert f'{{ key: "{key}"' in MODAL, key
    assert 'e.key === "Escape"' in MODAL


def test_overview_has_real_figures_and_two_panels() -> None:
    over = MODAL[MODAL.index('{tab === "overview" && ('):MODAL.index('{tab === "personal" && (')]
    for label in ("Basic Salary", "Subjects", "Classes", "Last Salary Paid"):
        assert f'label="{label}"' in over, label
    assert 'title="Employee Information"' in over and 'title="Employment"' in over


def test_payroll_tab_reads_payroll_details_and_masks_the_account() -> None:
    assert 'queryKey: ["payroll-details"]' in MODAL
    assert "d.staff_id === staff.id" in MODAL
    assert "`•••• ${String(pay.bank.account_no).slice(-4)}`" in MODAL


def test_fields_shown_before_are_still_shown() -> None:
    for label in ("Employee ID", "Designation", "Department", "Role", "Shift", "Joining Date",
                  "Subjects", "Classes", "Sections", "Class Teacher Of", "Timetable Load",
                  "Login Enabled", "Permission Profile", "Permissions", "Emergency Contact"):
        assert f'label="{label}"' in MODAL, label
    assert "CustomFieldReadout" in MODAL


def test_salary_payments_tab_shows_each_month_paid_pending_or_not_generated() -> None:
    assert 'queryFn: () => api.staffPayslips(staff.id)' in MODAL
    tab = MODAL[MODAL.index('{tab === "salary" && (() => {'):MODAL.index('{tab === "documents" && (')]
    for label in ("Months Paid", "Pending", "Total Paid", "Last Salary Paid"):
        assert f'label="{label}"' in tab, label
    for head in ("Month", "Gross", "Deductions", "Net Pay", "Status", "Paid On"):
        assert f">{head}</th>" in tab, head
    assert "Not generated" in tab and '<StatusPill label="Paid" on />' in tab and "Pending</span>" in tab
    assert "fmtDay(s?.paid_at)" in tab
    assert 'href="/employee-salary/payment-process"' in tab
    # the last twelve months (not before joining) are listed, so a missed month shows
    months = FORM[FORM.index("export function salaryMonths("):FORM.index("function fmtDay(")]
    assert "for (let i = 0; i < 12; i++)" in months and "if (join && m < join) break;" in months


def test_api_client_reads_one_employees_payslips() -> None:
    api = (ERP / "packages" / "shared-api" / "src" / "endpoints.ts").read_text(encoding="utf-8")
    assert "/api/erp/hr/payroll/payslips?staff_id=${encodeURIComponent(staffId)}" in api
    types = (ERP / "packages" / "shared-api" / "src" / "types.ts").read_text(encoding="utf-8")
    assert "paid_at?: string | null;" in types
