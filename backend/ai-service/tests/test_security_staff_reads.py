"""Security regression: AI reports and the knowledge corpus are staff reads.

``GET /api/ai/reports`` and ``GET /api/ai/documents`` were guarded by AI_TUTOR,
which every student and parent holds. The first returned every report in the
school (each child's name, the narrative about their marks, unsigned drafts);
the second the title of every indexed document, notes a teacher kept back from
the class included. No family screen reads either list.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Principal, Role  # noqa: E402

from app.api.routes import documents, reports  # noqa: E402


def _p(role: Role) -> Principal:
    return Principal(user_id="u1", school_id="s1", role=role,
                     permissions=frozenset(ROLE_PERMISSIONS[role]))


def _guard(router, path: str, method: str = "GET"):
    route = next(r for r in router.routes if r.path == path and method in r.methods)
    return [d.call for d in route.dependant.dependencies]


@pytest.mark.parametrize("guard", [reports._read, documents._read])
@pytest.mark.parametrize("role", [Role.STUDENT, Role.PARENT])
def test_a_student_or_parent_cannot_list_reports_or_documents(guard, role):
    with pytest.raises(ForbiddenError):
        asyncio.run(guard(principal=_p(role)))


@pytest.mark.parametrize("guard", [reports._read, documents._read])
@pytest.mark.parametrize("role", [Role.TEACHER, Role.PRINCIPAL])
def test_staff_still_list_them(guard, role):
    assert asyncio.run(guard(principal=_p(role))).role is role


def test_the_list_routes_use_those_guards():
    assert reports._read in _guard(reports.router, "/api/ai/reports")
    assert documents._read in _guard(documents.router, "/api/ai/documents")
