"""WEBS-013: a saved page keeps its words, and the draft preview carries them.

The case suspected that the Pages editor loaded a page without its content and
saved the empty fields back. It does not: the tester found Heading, Sub-heading
and Body still filled in after a reload and a save. What failed was step 4, the
preview, which showed the page title and no words at all; the school-site
templates now draw them (the fix for WEBS-016). These pin the server's half of
that path: the editor's own save, with only the menu label changed, keeps the
words, and the draft preview hands them to the templates.
"""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import site as routes  # noqa: E402
from app.schemas import SitePageUpdate  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"
WORDS = {"hero": {"heading": "Welcome to QA Test School", "sub": "A QA school"}, "body": "QA body text"}


def _home():
    return SimpleNamespace(
        id="h", school_id=SCHOOL, parent_id=None, slug="new-page", title="Home",
        nav_label=None, is_home=True, show_in_nav=True, sort_order=0, status="draft",
        content=dict(WORDS), sections=[], html=None, seo={},
        published_content=None, published_sections=None, published_html=None,
        updated_at=datetime.now(UTC),
    )


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None

    def scalars(self):
        return iter(self._rows)

    def first(self):
        return self._rows[0] if self._rows else None


class _Db:
    """Answers every SELECT with the one page, or no site settings."""

    def __init__(self, page):
        self.page = page

    async def execute(self, stmt):
        table = stmt.get_final_froms()[0].name
        return _Result([] if table == "site_settings" else [self.page])

    async def flush(self):
        pass

    async def refresh(self, *_a, **_k):
        pass

    async def commit(self):
        pass


def _run(coro, monkeypatch):
    async def paths(_db, _school):
        return {"h": ""}

    monkeypatch.setattr(routes, "_page_paths", paths)
    monkeypatch.setattr(routes, "active_school_id", lambda _p: SCHOOL)
    monkeypatch.setattr(routes, "_school_from_preview_token", lambda _t, **_k: SCHOOL)
    return asyncio.run(coro)


def test_webs_013_menu_label_save_keeps_heading_sub_and_body(monkeypatch):
    page = _home()
    # Exactly what "Save changes" sends, with only the menu label changed.
    sent = SitePageUpdate(
        title="Home", slug="new-page", nav_label="Start", parent_id=None,
        is_home=True, show_in_nav=True, content=WORDS,
    )
    out = _run(routes.update_page("h", sent, principal=None, db=_Db(page)), monkeypatch)
    assert out.nav_label == "Start"
    assert out.content == WORDS
    assert page.content == WORDS


def test_webs_013_draft_preview_carries_the_page_words(monkeypatch):
    out = _run(routes.preview_page("tok", path="", db=_Db(_home())), monkeypatch)
    assert out.title == "Home"
    assert out.content["hero"] == WORDS["hero"]
    assert out.content["body"] == "QA body text"
