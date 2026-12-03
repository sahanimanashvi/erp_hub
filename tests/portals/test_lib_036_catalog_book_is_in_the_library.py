"""LIB-036: a book added on Book Catalog is in the library everyone else reads.

The page used to keep its own list in the settings store ("library_books"),
which the Library dashboard, Issue (Scan) and the student catalogue never read,
so a book added there could not be counted, found or lent.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "library" / "catalog" / "page.tsx"


def test_the_catalog_reads_and_writes_the_library_books() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'queryKey: ["lib-books"], queryFn: () => api.libBooks()' in source
    assert "api.createLibBook(" in source
    assert "api.deleteLibBook(id)" in source
    # The barcode is the field Issue (Scan) matches a scanned code against.
    assert "isbn: b.barcode" in source


def test_books_left_in_the_old_list_can_be_moved_in() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "putLibrary(LEGACY_KEY, { items: next })" not in source
    assert "await api.putLibrary(LEGACY_KEY, { items: [] });" in source
    assert "Move into the library" in source
