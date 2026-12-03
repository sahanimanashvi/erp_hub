"""Bug sheet round 9 (Principal Portal), Admission.

BUG-57: Upload Enquiry is a button on the Enquiry Board, not a menu item; the
board's "Log enquiry" opens the one New Enquiry form instead of a short form.
BUG-58: the board's list holds what its cards count (every stage, or the card picked).
BUG-59: the pipeline's Add Enquiry opens the same New Enquiry form.
BUG-60/61: Invitees sits under Communication before Events, and downloads as PDF,
Excel or a picture.
BUG-62: Days to admit counts direct admissions (row written just after the student).
BUG-63: Lost shows 0, not blank, and has its own card.
BUG-64: Admission Analytics has one master export, Excel and PDF.
BUG-65/69: no future dates; a Session picker fills the range.
BUG-66: map tiles overlap by a pixel (no white seam).
BUG-67: every catchment area is named the same way; group by pincode or by town.
BUG-68: 2/5/10 km rings and a Distance from school column.
BUG-70: New Admission Report is out of the menu (address still works).
BUG-71: Enquiry Report downloads as PDF and lists each source's enquiries.
BUG-72: Admission Payments is "Application Fees Payment".
BUG-73: Admission Enquiry can set the stage; New / Follow Up say what they hold.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
COMP = WEB / "portals" / "principal" / "components"
LIB = WEB / "portals" / "principal" / "lib"
SIDEBAR = COMP / "shell" / "Sidebar.tsx"
ANALYTICS_API = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "admission_analytics.py"
MAP = ERP / "packages" / "shared-ui" / "src" / "components" / "catchment-map.tsx"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _module(label: str) -> str:
    nav = _r(SIDEBAR)
    start = nav.index(f'{{ label: "{label}", icon:')
    return nav[start: nav.index("] },", start)]


def test_upload_enquiry_is_a_board_button_not_a_menu_item() -> None:
    adm = _module("Admissions")
    assert "/admissions/upload-enquiry" not in adm
    assert '"/admissions/upload-enquiry": "/enquiries",' in _r(SIDEBAR)
    board = _r(APP / "enquiries" / "page.tsx")
    assert 'href="/admissions/upload-enquiry"' in board
    assert (APP / "admissions" / "upload-enquiry" / "page.tsx").exists()


def test_every_add_enquiry_opens_the_one_form() -> None:
    board = _r(APP / "enquiries" / "page.tsx")
    assert 'href="/admissions/enquiry/new?back=/enquiries"' in board
    assert "FormModal" not in board and "Log an enquiry" not in board
    pipeline = _r(APP / "admissions" / "page.tsx")
    assert 'href="/admissions/enquiry/new?back=/admissions"' in pipeline
    assert 'setModal("enquiry")' not in pipeline
    form = _r(APP / "admissions" / "enquiry" / "new" / "page.tsx")
    assert 'const BACK_TO = ["/admissions/enquiry", "/enquiries", "/admissions"];' in form
    assert "router.push(back)" in form


def test_board_list_matches_its_cards() -> None:
    board = _r(APP / "enquiries" / "page.tsx")
    assert 'a.stage === "enquiry" || a.stage === "application"' not in board
    assert 'stage === "all" ? all : all.filter((a) => a.stage === stage)' in board
    assert "api.admissions({ limit: 100 })" not in board
    assert 'queryKey: ["admissions", "all"]' in board
    # Enrolling from the board makes the student (Start Admission), not a bare stage change.
    assert "/admissions/start?enquiry=${a.id}" in board


def test_invitees_under_communication_before_events_with_downloads() -> None:
    assert "/invitees" not in _module("Admissions")
    comm = _module("Communication")
    assert comm.index('"/invitees"') < comm.index('"/events"')
    page = _r(APP / "invitees" / "page.tsx")
    assert re.search(r"\bdownloads\b", page)
    rm = _r(COMP / "RecordsModule.tsx")
    assert "{downloads && (" in rm and "<DownloadMenu" in rm
    files = _r(LIB / "table-files.ts")
    for fmt in ('"pdf"', '"xlsx"', '"png"'):
        assert fmt in files
    assert 'canvas.toBlob' in files


def test_days_to_admit_counts_direct_admissions() -> None:
    src = _r(ANALYTICS_API)
    assert "st.created_at >= a.created_at - interval '1 day'" in src
    assert "GREATEST(st.created_at::date - a.created_at::date, 0)" in src
    assert '"admitted_timed": int(timed.n or 0)' in src


def test_lost_is_zero_not_blank_and_has_a_card() -> None:
    page = _r(APP / "admissions" / "analytics" / "page.tsx")
    assert '{r.lost || ""}' not in page
    assert "{r.lost ?? 0}" in page
    assert '["Lost", String(d.total.lost ?? 0)]' in page


def test_analytics_master_export_and_dates() -> None:
    page = _r(APP / "admissions" / "analytics" / "page.tsx")
    assert 'label="Master export"' in page and 'formats={["xlsx", "pdf"]}' in page
    assert "masterSections(d)" in page
    assert "max={max}" in page and "<SessionPeriod" in page
    assert "there is no data from the future" in page
    sp = _r(COMP / "SessionPeriod.tsx")
    assert '" (current)"' in sp
    assert "end < t ? end : t" in sp  # a running session ends today, not in the future


def test_map_tiles_overlap_by_a_pixel() -> None:
    m = _r(MAP)
    assert "size.x + 1" in m and "size.y + 1" in m
    assert "new Seamless(TILE_URL" in m
    # plus-lighter (leaflet.css) adds the shared pixel twice where tiles meet: the white line.
    assert 'tile.style.mixBlendMode = "normal";' in m


def test_catchment_areas_named_one_way_and_grouping() -> None:
    api = _r(ANALYTICS_API)
    assert 'group: str = Query(default="pincode", pattern=r"^(pincode|town)$")' in api
    assert '"kind": "pincode" if key.startswith("pin:") else "town"' in api
    page = _r(APP / "admissions" / "catchment" / "page.tsx")
    assert "function areaName(" in page
    assert 'group === "town" ? "Town" : "Town (no pincode given)"' in page
    assert '<option value="town">Town</option>' in page


def test_catchment_distance_rings_and_column() -> None:
    page = _r(APP / "admissions" / "catchment" / "page.tsx")
    assert "const RINGS = [2, 5, 10];" in page
    assert "Distance from school" in page
    assert "function kmBetween(" in page
    assert "rings={showRings && schoolAt ? RINGS : []}" in page
    assert "Lf.circle([school.lat, school.lng], { radius: km * 1000" in _r(MAP)
    # The school's point is said honestly: its pincode, or the centre of its city.
    assert '"placed_by": ("pincode" if school_pin else "city")' in _r(ANALYTICS_API)


def test_catchment_session_and_pdf() -> None:
    page = _r(APP / "admissions" / "catchment" / "page.tsx")
    assert "<SessionPeriod" in page and "max={max}" in page
    assert 'formats={["pdf", "xlsx", "csv"]}' in page


def test_new_admission_report_out_of_the_menu() -> None:
    nav = _r(SIDEBAR)
    assert '{ href: "/reports/new-admission"' not in nav
    assert '"/reports/new-admission": "/admissions/analytics",' in nav
    assert (APP / "reports" / "new-admission" / "page.tsx").exists()


def test_enquiry_report_pdf_and_by_source_list() -> None:
    page = _r(APP / "admissions" / "enquiry-report" / "page.tsx")
    assert 'label="Download PDF"' in page and 'formats={["pdf", "xlsx"]}' in page
    assert "Show enquiries by source" in page
    assert "bySource.get(s.source)" in page


def test_application_fees_payment_name() -> None:
    assert '{ href: "/admissions/payments", label: "Application Fees"' in _r(SIDEBAR)
    assert '<Heading title="Application Fees" />' in _r(APP / "admissions" / "payments" / "page.tsx")


def test_admission_enquiry_stage_and_tabs() -> None:
    page = _r(APP / "admissions" / "enquiry" / "page.tsx")
    assert 'aria-label="Stage"' in page
    assert "...(stage !== row.stage && !row.enrolled_student_id ? { stage } : {})" in page
    assert "Move to {STAGE_LABEL[NEXT_STAGE[r.stage]!]}" in page
    assert "TAB_HINT[tab]" in page
    assert 'if (tab === "follow_up") out.sort(' in page
    # Follow Up needs the date of the next step.
    assert 'disabled={saving || (status === "follow_up" && !on)}' in page
