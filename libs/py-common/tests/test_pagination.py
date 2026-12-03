from skolar_common.pagination import Page, PaginationParams


def test_page_meta_math_middle_page():
    pg = PaginationParams(limit=10, offset=20)
    page = Page.create(["a", "b"], total=57, params=pg)
    assert page.meta.total == 57
    assert page.meta.page == 3
    assert page.meta.pages == 6
    assert page.meta.has_next is True
    assert page.meta.has_prev is True


def test_page_first_page_no_prev():
    pg = PaginationParams(limit=20, offset=0)
    page = Page.create([1, 2, 3], total=3, params=pg)
    assert page.meta.has_prev is False
    assert page.meta.has_next is False
    assert page.meta.pages == 1


def test_page_last_page_no_next():
    pg = PaginationParams(limit=20, offset=40)
    page = Page.create([], total=50, params=pg)
    assert page.meta.has_next is False
    assert page.meta.has_prev is True
