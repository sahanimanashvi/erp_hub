"""Bug sheet round 12 (Principal Portal, TEST 1), Classes / Class Teacher.

BUG-004: "Only one teacher can be assigned as a class teacher at a time." Re-test
30 Nov: "if a teacher is selected as a class teacher then it should not appear for
another class". Every class-teacher picker now leaves out a teacher who is
already class teacher of another section in the same session; the section being
edited keeps its own teacher. The co-class teacher picker is not part of the rule.
Server half: erp-service/tests/test_sheet_r12_class_teacher.py (409 naming the
other section).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
PORTAL = WEB / "portals" / "principal"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_bug004_one_helper_says_which_teachers_are_taken() -> None:
    lib = _r(PORTAL / "lib" / "class-teachers.ts")
    assert "export function classTeachersTaken(" in lib
    assert "if (s.id === forSection.id) continue;" in lib  # the section being edited is not "another"
    assert "if (forSection.class_teacher_id) taken.delete(forSection.class_teacher_id);" in lib  # keeps its own
    assert "if (year && otherYear && year !== otherYear) continue;" in lib  # same session only
    assert "pending[s.id] !== undefined ? pending[s.id] : s.class_teacher_id" in lib
    assert "assistant_teacher_id" not in lib  # main class teacher only


def test_bug004_classes_sections_drawer_leaves_taken_teachers_out() -> None:
    page = _r(APP / "academics" / "page.tsx")
    assert "classTeachersTaken(allSections, allClasses, sec)" in page
    assert "{staff.filter((s) => !taken.has(s.id)).map((s) => <option key={s.id} value={s.id}>{name(s)}</option>)}" in page
    assert "allSections={sectionsQ.data?.items ?? []}" in page and "allClasses={allClasses}" in page
    assert "one who already has a section is not listed" in page
    # The co-class teacher picker is unchanged (round 6).
    assert "{staff.filter((s) => s.id !== teacherId).map((s) =>" in page


def test_bug004_class_page_add_and_edit_section_leave_taken_teachers_out() -> None:
    page = _r(APP / "academics" / "class" / "page.tsx")
    assert "{teachers.filter((t) => !notFree.has(t.id)).map((t) =>" in page
    assert 'teacherSelect(teacherId, setTeacherId, "Class teacher for the new section", taken({}))' in page
    assert "`Class teacher for section ${sec.name}`, taken(sec))" in page
    assert 'useQuery({ queryKey: ["sections"], queryFn: () => api.sections() })' in page
    # The teacher is sent with the create, so a refused one (409) leaves no section
    # behind, and the server's reason (naming the other section) is shown.
    assert "class_teacher_id: teacherId || null })," in page
    assert "api.updateSection(sec.id, { class_teacher_id: teacherId })" not in page
    assert '{reason(create.error) || "Could not add the section. Please try again."}' in page
    api = _r(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert "createSection: (body: { class_id: string; name: string; capacity?: number; class_teacher_id?: string | null }) =>" in api


def test_bug004_setup_assign_stage_leaves_taken_teachers_out() -> None:
    stage = _r(PORTAL / "components" / "school-setup" / "AssignStage.tsx")
    assert "const taken = classTeachersTaken(sections, allClasses, s, teacherOf);" in stage
    assert "options={staffOptions.filter((o) => !taken.has(o.value))}" in stage
    # A teacher moved between sections is freed before the section taking them saves.
    assert "for (const s of ordered) await api.updateSection(s.id, { class_teacher_id: teacherOf[s.id] || null });" in stage


def test_bug004_no_other_principal_screen_sets_a_class_teacher() -> None:
    """Every screen that writes class_teacher_id goes through the helper."""
    writers = sorted(
        str(p.relative_to(WEB))
        for root in (APP, PORTAL)
        for p in root.rglob("*.tsx")
        if "updateSection(" in (t := _r(p)) and "class_teacher_id" in t
    )
    assert writers == [
        "app/(principal)/app/(app)/academics/class/page.tsx",
        "app/(principal)/app/(app)/academics/page.tsx",
        "portals/principal/components/school-setup/AssignStage.tsx",
    ]
    for w in writers:
        assert "classTeachersTaken(" in _r(WEB / w), w
