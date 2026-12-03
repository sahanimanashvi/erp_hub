"""The portal email pop-up is for the live demo only.

It asked every portal visitor who they were, including a school's own teachers
who had signed in for real. Now it shows only in a tab the website's demo
opened (isDemoSession, set by the demo sign-in and cleared on sign-out), and
never on a sign-in screen.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PROMPT = WEB / "components" / "visitors" / "PortalEmailPrompt.tsx"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_the_popup_asks_only_in_a_demo_tab() -> None:
    src = _r(PROMPT)
    ask = src[src.index("function shouldAsk"):src.index("export function PortalEmailPrompt")]
    assert "if (!isDemoSession()) return false;" in ask
    assert "if (isSignIn(path)) return false;" in ask


def test_the_popup_looks_again_after_the_demo_signs_in() -> None:
    # The demo is marked while its sign-in screen signs in, and the portal's
    # layout (where the pop-up lives) stays mounted into the dashboard, so a
    # check made once on mount would never see it.
    src = _r(PROMPT)
    assert "usePathname()" in src
    assert "}, [pathname, open]);" in src


def test_only_the_demo_door_marks_a_demo() -> None:
    for portal in ("staff", "student", "parent"):
        login = _r(WEB / "app" / f"({portal})" / portal / "login" / "page.tsx")
        assert "rememberDemoSession()" in login
    for portal in ("principal", "staff", "parent", "student"):
        assert "forgetDemoSession()" in _r(WEB / "portals" / portal / "lib" / "auth.tsx")


def test_the_popup_cannot_be_closed_without_filling_it_in() -> None:
    # No close button, no "Not now", no Esc, no click outside: the demo goes on
    # once the form is answered.
    src = _r(PROMPT)
    assert 'aria-label="Close"' not in src
    assert "Not now" not in src.split("*/", 1)[1]  # only the header comment names it
    assert '"Escape"' not in src
    assert "e.target === e.currentTarget" not in src
    assert "skolar.portalVisitor.later" not in src
    # Tab stays inside the form.
    assert 'e.key !== "Tab"' in src


def test_a_filled_form_the_server_could_not_save_does_not_lock_the_demo() -> None:
    src = _r(PROMPT)
    assert "if (res.status >= 500) { letInUnsaved(); return; }" in src
    assert "sessionStorage.setItem(UNSAVED_KEY" in src
    ask = src[src.index("function shouldAsk"):src.index("export function PortalEmailPrompt")]
    assert "sessionStorage.getItem(UNSAVED_KEY)" in ask
