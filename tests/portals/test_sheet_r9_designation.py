"""Bug sheet round 9 (Principal Portal), HR & Payroll > Designation.

BUG-76: the designation form has one field: pick a designation, or type a new
one. The separate Name box is gone, and picking one does not rename it.
BUG-78 / BUG-105: Home -> Dashboard governs the staff portal's Dashboard; with
it unticked the menu item goes and the guard sends the employee to the first
page their grant opens, never to a locked Dashboard.
BUG-112: My Subjects belongs to Class Management, not Homework.

The office modules (BUG-77, 106, 107, 109, 110, 114-117, 120) are this
worktree's main change: test_office_modules_portals.py.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
DESIG = WEB / "app" / "(principal)" / "app" / "(app)" / "staff" / "designation" / "page.tsx"
STAFF = WEB / "portals" / "staff"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_the_designation_form_has_one_name_field() -> None:
    src = _r(DESIG)
    assert 'aria-label="Designation name"' not in src
    assert ">Select Designation<" not in src
    assert 'aria-label="Designation"' in src
    assert "+ New designation “{typed}”" in src
    # Picking an existing one loads it; its name is not editable (no rename).
    assert "value={desigOpen ? desigSearch : (sel ? selName : name)}" in src
    assert "if (!sel) setName(v)" in src


def test_dashboard_is_governed_by_home() -> None:
    nav = _r(STAFF / "lib" / "nav.ts")
    assert '{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, module: "home" },' in nav
    assert "export function firstOpenHref(" in nav
    guard = _r(STAFF / "components" / "shell" / "ModuleGuard.tsx")
    assert 'item?.href === "/dashboard" && !allowed(item.module, item.href)' in guard
    assert "router.replace(home)" in guard
    assert 'href="/dashboard"' not in guard  # "back" goes to a page the employee has


def test_every_seeded_grant_keeps_the_dashboard() -> None:
    src = _r(DESIG)
    seeds = src[src.index("const DEFAULT_GRANTS"):src.index("const seedDesigs")]
    for line in seeds.splitlines():
        if "keys: [" in line and "keys: []" not in line:
            assert '"home"' in line, line
    assert 'const TEACHER_KEYS = ["home",' in src


def test_my_subjects_is_class_management() -> None:
    nav = _r(STAFF / "lib" / "nav.ts")
    assert '{ href: "/subjects", label: "My Subjects", icon: BookOpen, module: "class" },' in nav


def test_members_and_access_stays_the_principals() -> None:
    """BUG-119: Members & Access stays the principal's. The tree is the real
    menus now, and the principal-only pages are never offered or opened."""
    src = _r(DESIG)
    assert "PRINCIPAL_ONLY_PAGES in @skolar/api" in src
    priv = _r(ERP / "packages" / "shared-api" / "src" / "privileges.ts")
    assert 'PRINCIPAL_ONLY_PAGES = ["/members", "/staff/designation", "/setup/general"]' in priv
    menu = _r(WEB / "lib" / "office-menu.ts")
    assert "isPrincipalOnlyPage(c.href)" in menu
