"""Generic async repository for tenant-scoped models.

Subclass with a model to get create/get/list/update/delete for free. All queries
run under the RLS-scoped session, so tenant isolation is automatic; callers still
pass ``school_id`` on create so the RLS WITH CHECK passes.
"""

from __future__ import annotations

import uuid
from typing import Generic, TypeVar

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .database import Base

ModelT = TypeVar("ModelT", bound=Base)


class BaseRepository(Generic[ModelT]):
    model: type[ModelT]

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(self, **kwargs) -> ModelT:
        obj = self.model(**kwargs)
        self.session.add(obj)
        await self.session.flush()
        return obj

    async def get(self, obj_id: str | uuid.UUID) -> ModelT | None:
        return await self.session.get(self.model, obj_id)

    async def list_paginated(
        self, *, limit: int, offset: int, order_by=None, extra_where=None, **filters
    ) -> tuple[list[ModelT], int]:
        """A page of rows, plus the true total for that same filter.

        ``extra_where`` takes any SQLAlchemy clause, for the conditions
        ``**filters`` cannot express — an OR across two columns, an IN over a
        set. It is applied before the count, so paging a scoped list reports how
        many rows the caller can actually see rather than how many exist.
        """
        stmt = select(self.model)
        for field, value in filters.items():
            stmt = stmt.where(getattr(self.model, field) == value)
        if extra_where is not None:
            stmt = stmt.where(extra_where)
        total = await self.session.scalar(
            select(func.count()).select_from(stmt.subquery())
        )
        # The sort must be TOTAL, or LIMIT/OFFSET paging is undefined: a seeded
        # school inserts a whole class in one statement, so dozens of rows share
        # a created_at to the microsecond and Postgres is free to order the ties
        # differently per query. Walking the pages then returned some students
        # twice and never returned others — 379 rows fetched, 367 distinct, and
        # a class picker that listed pupils from other classes (React saw the
        # duplicate keys and kept the stale <option>s). The primary key breaks
        # every tie, so the same row is on the same page every time.
        tiebreak = getattr(self.model, "id", None)
        if order_by is None:
            ordering = [self.model.created_at.desc()]
        elif isinstance(order_by, (list, tuple)):
            ordering = list(order_by)
        else:
            ordering = [order_by]
        if tiebreak is not None:
            ordering.append(tiebreak)
        stmt = stmt.order_by(*ordering)
        res = await self.session.execute(stmt.limit(limit).offset(offset))
        return list(res.scalars()), int(total or 0)

    async def list_all(self, order_by=None, **filters) -> list[ModelT]:
        stmt = select(self.model)
        for field, value in filters.items():
            stmt = stmt.where(getattr(self.model, field) == value)
        if order_by is not None:
            stmt = stmt.order_by(order_by)
        res = await self.session.execute(stmt)
        return list(res.scalars())

    async def update(self, obj: ModelT, **changes) -> ModelT:
        for k, v in changes.items():
            if v is not None:
                setattr(obj, k, v)
        await self.session.flush()
        # Refresh within the async context so server-side onupdate columns (e.g.
        # updated_at) are reloaded here — otherwise later attribute access in sync
        # serialization triggers a lazy SELECT and raises MissingGreenlet.
        await self.session.refresh(obj)
        return obj

    async def delete(self, obj: ModelT) -> None:
        await self.session.delete(obj)
        await self.session.flush()
