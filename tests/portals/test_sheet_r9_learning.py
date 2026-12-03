"""Bug sheet round 9 (Principal Portal), Learning.

BUG-22/23: Create Homework / Create Assignment open the Create Homework form
(?type=assignment for an assignment) from Courses and from Homework & Assignments
(Manage Homework renamed); Create Homework is no longer a menu item.
BUG-24: Courses' study materials have View and Edit.
BUG-25: Create Study Document is a pop-up on View Study Document.
BUG-26/27: the editor's Undo/Redo use its own history; a list button replaces the
other kind of list and toggles its own off; Quote wraps in quotation marks.
BUG-28/29: Schedule Online Class buttons and empty date/time match the portal;
one Online Classes page (form + the full list with Edit/Delete).
BUG-30: Virtual Classroom's list scrolls inside its card.
BUG-31: homework with no session shows under any session; the report keeps its title.
BUG-32: a school's section picker says "Section".
BUG-33: Update Homework Report downloads one report or all; no separate page in the menu.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
COMP = WEB / "portals" / "principal" / "components"
SIDEBAR = COMP / "shell" / "Sidebar.tsx"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_create_buttons_open_the_create_homework_form() -> None:
    courses = _r(APP / "courses" / "page.tsx")
    assert 'onClick={() => router.push(createTaskHref("homework"))}' in courses
    assert 'onClick={() => router.push(createTaskHref("assignment"))}' in courses
    assert 'modal === "homework"' not in courses and 'modal === "assignment"' not in courses
    assert '<PageTitle>{"Courses"}</PageTitle>' in courses
    manage = _r(APP / "homework" / "manage" / "page.tsx")
    assert '<PageTitle>{"Homework"}</PageTitle>' in manage
    assert 'href={createHref("assignment")}' in manage
    create = _r(APP / "homework" / "create" / "page.tsx")
    assert 'params.get("type") === "assignment"' in create
    assert "task_type: kind," in create
    assert "<Suspense" in create


def test_menu_has_one_entry_per_learning_screen() -> None:
    side = _r(SIDEBAR)
    for gone in ('label: "Create Homework"', 'label: "Download Homework Report"', 'label: "Create Study Document"',
                 'label: "All Scheduled Online Classes"', 'label: "Manage Homework"'):
        assert gone not in side, gone
    assert '{ href: "/homework/manage", label: "Homework", stage: "Homework" }' in side
    assert '{ href: "/online-class/add", label: "Online Classes", stage: "Online classes" }' in side
    for old, new in (("/homework/create", "/homework/manage"), ("/homework/download-report", "/homework/update-report"),
                     ("/study-documents/create", "/study-documents/view"), ("/online-class/all", "/online-class/add")):
        assert f'"{old}": "{new}",' in side


def test_course_materials_can_be_viewed_and_edited() -> None:
    src = _r(APP / "courses" / "page.tsx")
    assert "onClick={() => void viewMaterial(m)}" in src
    assert "onClick={() => setEditMaterial(m)}" in src
    assert "api.updateCourseMaterial(id, body)" in src


def test_study_document_form_is_a_pop_up_with_its_own_history() -> None:
    view = _r(APP / "study-documents" / "view" / "page.tsx")
    assert '<StudyDocumentForm notify={notify} onCreated={() => setCreating(false)} />' in view
    form = _r(COMP / "StudyDocumentForm.tsx")
    assert 'document.execCommand("undo")' not in form
    assert '{ Icon: Undo2, label: "Undo", run: undo }' in form
    assert 'run: () => listLines("bullet")' in form and 'run: () => listLines("number")' in form
    assert "const off = lines.every((l) => same.test(l));" in form
    assert "`“${chunk}”`" in form


def test_online_classes_are_one_page() -> None:
    add = _r(APP / "online-class" / "add" / "page.tsx")
    assert "<OnlineClassesList" in add and "onEdit={setEditRow}" in add
    assert "bg-emerald-600" not in add
    assert 'form.date ? "" : "text-slate-400"' in add
    lst = _r(COMP / "OnlineClassesList.tsx")
    assert '{editable && <th className="px-4 py-3 text-right">Action</th>}' in lst


def test_virtual_classroom_list_scrolls_in_its_card() -> None:
    src = _r(APP / "virtual-classroom" / "page.tsx")
    assert '<div className="max-h-[70vh] overflow-auto">' in src
    assert '<thead className="sticky top-0 z-10 bg-white">' in src


def test_sessionless_homework_shows_under_any_session_and_the_report_keeps_its_title() -> None:
    api = _r(ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "homework.py")
    assert "or_(HomeworkTask.academic_year_id == academic_year_id, HomeworkTask.academic_year_id.is_(None))" in api
    rep = _r(APP / "homework" / "update-report" / "page.tsx")
    assert "{applied.title || task?.title || \"\"}" in rep


def test_update_report_downloads_one_or_all() -> None:
    rep = _r(APP / "homework" / "update-report" / "page.tsx")
    assert "Download all homework" in rep and "Download this report" in rep
    assert "async function downloadAll()" in rep


def test_a_school_sees_section() -> None:
    for rel in ("homework/create/page.tsx", "homework/update-report/page.tsx", "homework/download-report/page.tsx"):
        src = _r(APP / rel)
        assert "<Lbl req>{sectionLabel}</Lbl>" in src, rel
        assert "Class (Year/Semester)</Lbl>" not in src, rel
    assert "<Lbl req>{sectionLabel}</Lbl>" in _r(COMP / "StudyDocumentForm.tsx")
