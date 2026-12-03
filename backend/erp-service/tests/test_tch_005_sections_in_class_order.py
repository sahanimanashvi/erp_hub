"""Teacher bug sheet BUG-005: "sort the class selection on the dropdown as per
the class rank; the class selection shows in random order (universal problem
on every portal)".

The section list (`GET /api/erp/sections`) had no order, so it fell back to the
repository default, newest first: every "Class · Section" picker built on it
listed classes in the order the school happened to create them. It now sorts by
the class's teaching order (app/class_order.py, the same keys as the class
list and a teacher's own classes: grade read from the name, else `level`;
Nursery/LKG/UKG first), then by section name.

No database: the route runs against a fake session that records the statement,
which is compiled for Postgres and its ORDER BY read.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
import uuid
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes import academics, teaching  # noqa: E402
from app.class_order import class_teaching_order  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import Principal  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402


class _Rows:
    def scalars(self):
        return []


class _CaptureDB:
    def __init__(self):
        self.statements = []

    async def scalar(self, stmt, *a, **k):
        return 0

    async def execute(self, stmt, *a, **k):
        self.statements.append(stmt)
        return _Rows()


def _sql(clause) -> str:
    """Postgres SQL with the values inline, lower-cased."""
    compiled = clause.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})
    return str(compiled).lower()


def _order_by_sql(class_id=None) -> str:
    db = _CaptureDB()
    asyncio.run(
        academics.list_sections(
            pg=PaginationParams(limit=100, offset=0),
            class_id=class_id,
            _=Principal(user_id=uuid.uuid4(), school_id=uuid.uuid4()),
            db=db,
        )
    )
    sql = _sql(db.statements[-1])
    return sql.split("order by", 1)[1].split(" limit ", 1)[0]


def test_sections_are_ordered_by_their_class_then_name() -> None:
    order = _order_by_sql()
    # Not newest-first any more.
    assert "created_at desc" not in order
    # The class's grade (the number in its name, else level), the pre-primary
    # rank, level, the class name - each looked up for the section's class.
    assert order.count("from classes") == 4
    assert "classes.id = sections.class_id" in order
    assert "substring(classes.name" in order
    assert "nursery" in order and "lkg" in order and "ukg" in order
    # Then the section's own name, then the id as the paging tiebreak.
    tail = order.rsplit(")", 1)[1]
    assert tail.index("sections.name") < tail.index("sections.id")


def test_filtering_by_class_keeps_the_order() -> None:
    order = _order_by_sql(class_id=uuid.uuid4())
    assert "sections.name" in order
    assert "created_at desc" not in order


def test_classes_and_sections_share_one_teaching_order() -> None:
    assert "class_teaching_order()" in inspect.getsource(academics.list_classes)
    assert "class_teaching_order()" in inspect.getsource(academics.list_sections)
    keys = [_sql(k) for k in class_teaching_order()]
    assert "substring" in keys[0] and "level" in keys[0]
    assert "nursery" in keys[1]
    assert keys[2] == "classes.level"
    assert keys[3] == "classes.name"


def test_the_name_number_wins_over_a_stale_level() -> None:
    # Principal BUG-018: "Class 13" that kept level 9 must not sort between 9
    # and 10, so level is only the fallback inside the grade's COALESCE.
    grade = _sql(class_teaching_order()[0])
    assert grade.index("substring") < grade.index("classes.level")
    assert "case when (classes.level > 0)" not in grade


class _MineRows:
    def all(self):
        return []


class _MineDB:
    def __init__(self):
        self.statements = []

    async def execute(self, stmt, *a, **k):
        self.statements.append(stmt)
        return _MineRows()


def test_a_teachers_own_classes_come_in_teaching_order(monkeypatch) -> None:
    # /teaching-assignments/mine ordered by level, name: with every level 0
    # that read the name as text, Class 10 before Class 2.
    async def staff_id(principal, db):
        return str(uuid.uuid4())

    monkeypatch.setattr(teaching, "my_staff_id", staff_id)
    db = _MineDB()
    asyncio.run(teaching.my_assignments(principal=Principal(user_id=uuid.uuid4(), school_id=uuid.uuid4()), db=db))
    order = _sql(db.statements[-1]).split("order by", 1)[1]
    assert "substring(classes.name" in order and "nursery" in order
    assert order.index("substring") < order.index("sections.name") < order.index("subjects.name")
