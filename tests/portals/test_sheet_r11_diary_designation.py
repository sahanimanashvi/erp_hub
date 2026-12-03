"""Sheet round 11: Daily Diary (BUG-159, 160, 161) and Employee Designation (DES-1, DES-2)."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
API = ERP / "packages" / "shared-api" / "src"
WRITER = WEB / "components" / "diary" / "DiaryWriter.tsx"
FEED = WEB / "components" / "diary" / "DiaryFeed.tsx"
PRINCIPAL = WEB / "app" / "(principal)" / "app" / "(app)" / "communication" / "daily-diary" / "page.tsx"
DESIG = WEB / "app" / "(principal)" / "app" / "(app)" / "staff" / "designation" / "page.tsx"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


# ---------------------------------------------------------------- BUG-159

def test_159_the_principal_and_teachers_write_through_the_diary_api():
    assert "<DiaryWriter" in read(PRINCIPAL)
    staff = read(WEB / "app" / "(staff)" / "staff" / "(app)" / "diary" / "page.tsx")
    assert "<DiaryWriter" in staff and "useMyClasses" in staff  # only the teacher's own classes
    w = read(WRITER)
    assert "api.createDiary(" in w and "api.diaryEntries()" in w
    ends = read(API / "endpoints.ts")
    assert '"/api/erp/diary"' in ends and "/api/erp/diary/mine" in ends


def test_159_students_and_parents_read_it_and_the_bell_opens_it():
    assert "<DiaryFeed />" in read(WEB / "app" / "(student)" / "student" / "(app)" / "diary" / "page.tsx")
    parent = read(WEB / "app" / "(parent)" / "parent" / "(app)" / "diary" / "page.tsx")
    assert "<DiaryFeed forParent studentId={activeChild?.id} />" in parent  # the top bar's child
    assert "api.myDiary()" in read(FEED)
    assert '{ href: "/diary", label: "Daily Diary"' in read(WEB / "portals" / "student" / "components" / "shell" / "Sidebar.tsx")
    assert '{ href: "/diary", label: "Daily Diary" }' in read(WEB / "portals" / "parent" / "lib" / "nav-groups.ts")
    assert '{ href: "/diary", label: "Daily Diary", icon: NotebookPen, module: "communication" }' in read(WEB / "portals" / "staff" / "lib" / "nav.ts")
    for portal in ("student", "parent"):
        assert 'diary: "/diary"' in read(WEB / "portals" / portal / "components" / "shell" / "Topbar.tsx")


# ---------------------------------------------------------------- BUG-160

def test_160_the_form_offers_the_entry_on_file_instead_of_a_second_one():
    w = read(WRITER)
    assert 'data-testid="diary-duplicate"' in w
    assert "Open it to update" in w
    # Refused before saving, and the server's 409 names the entry too.
    assert "if (onFile)" in w and "existingDiaryId(" in w
    assert "existing_id" in read(API / "diary.ts")


# ---------------------------------------------------------------- BUG-161

def test_161_the_list_has_edit_and_delete_with_a_confirm():
    w = read(WRITER)
    assert "api.updateDiary(" in w and "api.deleteDiary(" in w
    assert "Delete this diary entry?" in w
    assert "r.can_edit ?" in w  # a teacher's colleagues' entries are view only


# ---------------------------------------------------------------- DES-1, DES-2

def test_des1_the_designation_label_wins_over_the_role_label():
    src = read(API / "privileges.ts")
    assert "designationMatches(d.name, [designation])) ??" in src
    assert "designationMatches(d.name, [role]))" in src
    assert "designationMatches(d.name, [designation, role])" not in src


def test_des1_custom_access_is_said_plainly():
    assert 'data-testid="custom-access-note"' in read(DESIG)


def test_des2_a_designation_can_be_reset_to_its_default():
    src = read(DESIG)
    assert 'data-testid="designation-reset-default"' in src
    assert "builtInDefault(" in src and "seedDesigs()" in src
    # Behind a confirm, and only for a designation that has a built-in default.
    assert "setResetAsk(true)" in src and "{sel && selDefault && (" in src
