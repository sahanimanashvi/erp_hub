"""Employee -> Designation ticks the real menus, and the portals show exactly that.

The privilege tree was a hand-made list ("Employee: Add Employee, Create
Employee Login, Disable Employee...") that matched neither portal's menu, and a
tick opened its whole module: the staff portal's School office then listed every
principal page of the module, grouped its own way (Admissions held the Students
and Certificates pages). Now:

* the tree is the staff portal's own menu items, then the principal portal's
  office pages in that menu's groups, names and order (lib/office-menu.ts);
* a tick is one page, "<module>::<path>", and the staff menu, the staff route
  guard, the School office menu and the principal portal's OfficeGuard open
  exactly the ticked pages;
* the server still grants by module (it reads the part before "::"), and a
  module whose saved ticks name no page (saved before this) stays open whole.

Also: the menu drawer's background faded to a see-through tint at the bottom,
so the page behind it showed through; it now sits on solid white.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PRIV = ERP / "packages" / "shared-api" / "src" / "privileges.ts"
DESIG = WEB / "app" / "(principal)" / "app" / "(app)" / "staff" / "designation"
STAFF = WEB / "portals" / "staff"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_the_tree_is_built_from_the_two_menus() -> None:
    tree = _r(DESIG / "privilege-tree.ts")
    assert 'import { NAV as STAFF_NAV } from "@staff/lib/nav";' in tree
    assert 'import { officeMenuGroups } from "@/lib/office-menu";' in tree
    assert "id: `${item.module}::${item.href}`" in tree
    menu = _r(WEB / "lib" / "office-menu.ts")
    assert 'from "@principal/components/shell/Sidebar"' in menu
    assert "id: `${key}::${c.href}`" in menu
    page = _r(DESIG / "page.tsx")
    assert "const MODULES: Mod[]" not in page  # the hand-made list is gone
    assert "privilegeTree()" in page


def test_older_grants_show_as_what_they_open() -> None:
    tree = _r(DESIG / "privilege-tree.ts")
    assert "export function asTreeTicks(" in tree
    page = _r(DESIG / "page.tsx")
    assert page.count("asTreeTicks(") >= 3  # a designation, a teacher's grant, the table count


def test_every_portal_opens_exactly_the_ticked_pages() -> None:
    hooks = _r(STAFF / "lib" / "hooks.ts")
    assert "pageGrantAllows(grants, moduleKey, href)" in hooks
    assert "allowed(item.module, item.href)" in _r(STAFF / "components" / "shell" / "Sidebar.tsx")
    assert "!allowed(item.module, item.href)" in _r(STAFF / "components" / "shell" / "ModuleGuard.tsx")
    links = _r(STAFF / "components" / "shell" / "OfficeLinks.tsx")
    assert "officePageAllowed(grants, p.href, menu)" in links
    office = _r(WEB / "portals" / "principal" / "lib" / "office-access.tsx")
    assert "officePageAllowed(grants, path, officeMenuPages())" in office


def test_the_menu_drawer_is_opaque() -> None:
    shell = _r(ERP / "packages" / "shared-ui" / "src" / "components" / "shell.tsx")
    assert 'shellAside = "border-r border-slate-100 bg-white bg-gradient-to-b' in shell


CASES = [
    ("a ticked page opens", "officePageAllowed", [["admission::/enquiries"], "/enquiries"], True),
    ("its unticked neighbour does not", "officePageAllowed", [["admission::/enquiries"], "/admissions/enquiry"], False),
    ("a record under a ticked page opens", "officePageAllowed", [["admission::/students"], "/students/123"], True),
    ("the longest menu page decides", "officePageAllowed", [["admission::/students"], "/students/upload"], False),
    ("an older module tick opens the module", "officePageAllowed", [["admission::Enquiries"], "/admissions/enquiry"], True),
    ("another module stays shut", "officePageAllowed", [["admission::/students"], "/billing"], False),
    ("principal-only pages never open", "officePageAllowed", [None, "/staff/designation"], False),
    ("a staff page not ticked stays shut", "pageGrantAllows", [["class::/notes"], "class", "/lesson-plans"], False),
    ("a staff page ticked opens", "pageGrantAllows", [["class::/notes"], "class", "/notes"], True),
    ("an older staff tick opens the module", "pageGrantAllows", [["class::Add Session"], "class", "/lesson-plans"], True),
]
MENU = ["/admissions/enquiry", "/enquiries", "/admissions", "/students", "/students/upload", "/billing"]


@pytest.mark.skipif(shutil.which("node") is None, reason="needs node")
def test_the_access_rules() -> None:
    calls = []
    for _, fn, args, _want in CASES:
        calls.append([fn, args + [MENU]] if fn == "officePageAllowed" else [fn, args])
    script = (
        f"const m = await import({json.dumps(str(PRIV))});"
        f"const calls = {json.dumps(calls)};"
        "console.log(JSON.stringify(calls.map(([fn, a]) => m[fn](...a))));"
    )
    run = subprocess.run(
        ["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
        capture_output=True, text=True, timeout=60,
    )
    if run.returncode != 0 and "strip-types" in run.stderr:
        pytest.skip("this node cannot run TypeScript")
    assert run.returncode == 0, run.stderr
    got = json.loads(run.stdout)
    for (name, _, _, want), result in zip(CASES, got):
        assert result is want, name
