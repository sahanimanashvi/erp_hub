"""Principal TEST 2 BUG-046 / BUG-048: the book forms offer the school's own categories.

BUG-046: the Book Catalog's category dropdown was a built-in list (Textbook,
Reference, Fiction, Magazine ...) and never read Setup > Library Setup, and a
category added there was kept only once Save Settings was pressed.
BUG-048: the built-in options go; a book keeps its category and shows it.
The API holds a new or changed category to the school's list
(backend/erp-service/tests/test_sheet_r5_048_library_categories.py).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app"
LIB = APP / "(principal)" / "app" / "(app)" / "library"
CATALOG = (LIB / "catalog" / "page.tsx").read_text(encoding="utf-8")
LIBRARY = (LIB / "page.tsx").read_text(encoding="utf-8")
HOOK = (LIB / "library-categories.ts").read_text(encoding="utf-8")
SETUP = (APP / "(principal)" / "app" / "(app)" / "setup" / "library" / "page.tsx").read_text(encoding="utf-8")
STAFF = (APP / "(staff)" / "staff" / "(app)" / "library" / "catalog" / "page.tsx").read_text(encoding="utf-8")

BUILT_IN = ('"Textbook"', '"Magazine"', '"Encyclopedia"', '"Academic"', '"Others"')


def test_sheet_r5_046_the_catalog_reads_the_schools_categories() -> None:
    assert 'from "../library-categories"' in CATALOG
    assert "options={categories.names}" in CATALOG
    assert 'queryKey: ["setting", "library_settings"]' in HOOK


def test_sheet_r5_046_a_category_is_saved_as_soon_as_it_is_added() -> None:
    add = SETUP[SETUP.index("function addCategory("):SETUP.index("function removeCategory(")]
    assert "catsMut.mutate(" in add
    assert "Save Settings to keep it" not in SETUP


def test_sheet_r5_048_no_built_in_category_list_is_left() -> None:
    for src in (CATALOG, LIBRARY, STAFF):
        assert "const CATEGORIES" not in src and "FALLBACK_CATEGORIES" not in src
        assert not [w for w in BUILT_IN if w in src]


def test_sheet_r5_048_a_book_keeps_and_shows_its_own_category() -> None:
    assert '{b.category || "Uncategorised"}' in CATALOG
    # Editing (Staff Portal) keeps a book's old category on offer.
    assert "useLibraryCategories(initial?.category)" in STAFF
    assert "export function withCurrent(" in HOOK
