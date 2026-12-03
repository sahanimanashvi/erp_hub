"""WEBS-016: a published site's menu leads with its home page.

The principal ticks "Show in menu" and gives the home page a menu label, but the
menu was built without it whatever the tick said, so the public site's nav had
About Us and no way back to Home. The page's heading and body text (the other
half of WEBS-016) are drawn by the school-site templates.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import site as routes  # noqa: E402


def _page(pid, title, slug, *, home=False, show=True, label=None, parent=None):
    return SimpleNamespace(
        id=pid, title=title, slug=slug, is_home=home, show_in_nav=show,
        nav_label=label, parent_id=parent,
    )


def _nav(pages):
    paths = {str(p.id): ("" if p.is_home else p.slug) for p in pages}
    return [(n.label, n.path) for n in routes._build_nav(pages, paths)]


def test_webs_016_home_page_shown_in_menu_leads_it():
    pages = [
        _page("a", "About Us", "about-us"),
        _page("h", "Home", "home", home=True, label="Home"),
    ]
    assert _nav(pages) == [("Home", ""), ("About Us", "about-us")]


def test_webs_016_home_page_uses_title_without_a_label():
    pages = [_page("h", "Home", "home", home=True)]
    assert _nav(pages) == [("Home", "")]


def test_webs_016_home_page_left_out_of_menu_stays_out():
    pages = [
        _page("h", "Home", "home", home=True, show=False),
        _page("a", "About Us", "about-us"),
    ]
    assert _nav(pages) == [("About Us", "about-us")]
