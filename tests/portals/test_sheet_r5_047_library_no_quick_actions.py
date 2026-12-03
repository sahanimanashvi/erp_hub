"""Principal TEST 2 BUG-047: the Library page's Quick Actions card is gone.

Most of its buttons repeated the ones at the top (Add New Book, Import Books,
Issue Book) or elsewhere on the page (View Members is the Total Members tile,
Category Overview the category card's View All). Return Book was found nowhere
else, so it moved to the top.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "library" / "page.tsx").read_text(encoding="utf-8")


def test_sheet_r5_047_the_quick_actions_card_is_gone() -> None:
    assert ">Quick Actions<" not in PAGE
    assert "quickActions" not in PAGE and "function quickAction(" not in PAGE


def test_sheet_r5_047_return_book_moved_to_the_top() -> None:
    top = PAGE[PAGE.index("<StatsBar"):PAGE.index("</StatsBar>")]
    for action in ('setModal("book")', 'setModal("import")', 'setModal("issue")', 'setModal("return")'):
        assert action in top, action


def test_what_it_repeated_is_still_reachable() -> None:
    assert 'case "Total Members": router.push("/students")' in PAGE
    assert "onClick={() => setCatOpen(true)}" in PAGE
