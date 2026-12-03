"""Principal BUG-346 (re-test): Members & Access, Add Member's department.

The earlier round took the typed Department box off Add Member (a membership
has no department column, so it saved nothing); the tester wants to pick one.
Add and Edit Member now have a Department dropdown of the school's departments
(Employee > Department, the list the staff form uses), with "Not assigned", and
Edit keeps a department typed in before the list as it is. It is saved on the
person's staff record when they have one, otherwise in the `member_departments`
setting, which erp-service checks.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "members" / "page.tsx").read_text(encoding="utf-8")
RULES = (ERP / "backend" / "erp-service" / "app" / "setting_rules.py").read_text(encoding="utf-8")
ADD = PAGE[PAGE.index('title="Add Member"'):PAGE.index("{/* Invite User */}")]
EDIT = PAGE[PAGE.index('title="Edit Member"'):PAGE.index("{/* Delete confirm */}")]


def test_the_departments_are_the_schools_own_list() -> None:
    assert 'import { useDepartmentNames } from "@principal/lib/staff-masters";' in PAGE
    assert "const deptNames = useDepartmentNames();" in PAGE


def test_add_member_picks_a_department() -> None:
    assert '{ name: "department", label: "Department", type: "select", options: departmentOptions(deptNames), defaultValue: NO_DEPT, full: true }' in ADD


def test_edit_member_keeps_a_typed_department() -> None:
    assert "options: departmentOptions(deptNames, editing.dept)" in EDIT
    assert "`${editing.dept}${KEEP_SUFFIX}`" in EDIT
    fn = PAGE[PAGE.index("function departmentOptions("):PAGE.index("function fromApi(")]
    assert "!names.includes(current)" in fn and "return [NO_DEPT, ...keep, ...names];" in fn
    assert "v.endsWith(KEEP_SUFFIX) ? v.slice(0, -KEEP_SUFFIX.length) : v" in fn
    assert 'if (!v || v === NO_DEPT) return "";' in fn


def test_the_department_is_saved_where_it_is_read() -> None:
    save = PAGE[PAGE.index("async function saveDepartment("):PAGE.index("// An error from a dialog's save")]
    assert "api.updateStaff(staffRow.id, { profile: { department: dept } })" in save
    assert "api.putSetting<MemberDeptDoc>(MEMBER_DEPT_KEY, { by_user: byUser })" in save
    assert 'const MEMBER_DEPT_KEY = "member_departments";' in PAGE
    assert "dept: s?.dept || memberDepts?.[String(m.user_id)] || m.department" in PAGE
    assert "await saveDepartment(created.user_id, dept);" in PAGE
    assert "await saveDepartment(editing.userId, dept);" in PAGE


def test_roles_and_access_are_untouched() -> None:
    # Only role and status go to the membership, as before.
    upd = PAGE[PAGE.index("const updateMut = useMutation({"):PAGE.index("const resendMut")]
    assert "department" not in upd


def test_the_api_checks_the_setting() -> None:
    assert 'if key == "member_departments":' in RULES
