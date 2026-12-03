"""Standard pagination: one envelope shape and one params dependency for every list.

Usage in a route:

    @router.get("", response_model=Page[SchoolOut])
    async def list_schools(pg: PaginationParams = Depends()):
        items, total = await repo.list_paginated(limit=pg.limit, offset=pg.offset)
        return Page.create(items, total=total, params=pg)
"""

from __future__ import annotations

from typing import Generic, TypeVar

from fastapi import Query
from pydantic import BaseModel, Field

T = TypeVar("T")

DEFAULT_LIMIT = 20
MAX_LIMIT = 100


class PaginationParams:
    """Offset/limit pagination, injected via ``Depends()``."""

    def __init__(
        self,
        limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT, description="Page size"),
        offset: int = Query(0, ge=0, description="Rows to skip"),
    ) -> None:
        self.limit = limit
        self.offset = offset

    @property
    def page(self) -> int:
        return self.offset // self.limit + 1


class PageMeta(BaseModel):
    total: int = Field(description="Total matching rows")
    limit: int
    offset: int
    page: int
    pages: int = Field(description="Total number of pages")
    has_next: bool
    has_prev: bool


class Page(BaseModel, Generic[T]):
    items: list[T]
    meta: PageMeta

    @classmethod
    def create(cls, items: list[T], *, total: int, params: PaginationParams) -> Page[T]:
        pages = (total + params.limit - 1) // params.limit if params.limit else 0
        return cls(
            items=items,
            meta=PageMeta(
                total=total, limit=params.limit, offset=params.offset,
                page=params.page, pages=pages,
                has_next=params.offset + params.limit < total,
                has_prev=params.offset > 0,
            ),
        )
