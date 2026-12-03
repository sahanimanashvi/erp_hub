"""Security regression: ``can_access`` enforces the permission it is given.

It used to check only for a school context and ignore its argument, so every
member of a school (a parent, a student) could run, export and schedule the
school's reports (analytics-service routes/reports.py). The reports keys are
now held to ``analytics:view``, which only the principal's role holds.
"""
from __future__ import annotations

import re
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from skolar_common.auth import KEY_TO_PERMISSION, build_auth
from skolar_common.exceptions import register_exception_handlers
from skolar_common.rbac import Permission, Principal
from skolar_common.security import create_token

SECRET = "test-secret-for-can-access-0123456789abcdef"
ROOT = Path(__file__).resolve().parents[3]


def _app():
    auth = build_auth(secret=SECRET, algorithm="HS256")
    app = FastAPI()
    register_exception_handlers(app)
    guard = auth.can_access("reports.export")

    @app.get("/r")
    async def r(p: Principal = Depends(guard)) -> dict:
        return {"user": p.user_id}

    return TestClient(app)


def _token(**claims) -> dict:
    tok = create_token(subject="u1", secret=SECRET, algorithm="HS256",
                       expires_delta=timedelta(minutes=5), token_type="access", extra_claims=claims)
    return {"Authorization": f"Bearer {tok}"}


@pytest.mark.parametrize("role", ["parent", "student", "teacher", "accountant", "hr", "staff"])
def test_school_members_without_the_permission_are_refused(role) -> None:
    r = _app().get("/r", headers=_token(sch="s1", role=role))
    assert r.status_code == 403


def test_the_principal_is_let_in() -> None:
    assert _app().get("/r", headers=_token(sch="s1", role="principal")).status_code == 200


def test_an_employee_whose_token_carries_the_permission_is_let_in() -> None:
    r = _app().get("/r", headers=_token(sch="s1", role="accountant", perms=["analytics:view"]))
    assert r.status_code == 200


def test_the_super_admin_needs_no_school() -> None:
    assert _app().get("/r", headers=_token(role="superadmin")).status_code == 200


def test_no_school_context_is_refused() -> None:
    assert _app().get("/r", headers=_token(role="principal")).status_code == 403


def test_no_token_is_refused() -> None:
    assert _app().get("/r").status_code == 401


def test_an_unmapped_key_fails_at_startup_not_open() -> None:
    auth = build_auth(secret=SECRET, algorithm="HS256")
    with pytest.raises(ValueError):
        auth.can_access("reports.veiw")


def test_every_key_maps_to_a_real_permission() -> None:
    assert all(isinstance(p, Permission) for p in KEY_TO_PERMISSION.values())


def test_the_portal_map_matches_the_server_map() -> None:
    path = ROOT / "frontend/website/portals/principal/lib/permissions.tsx"
    src = path.read_text(encoding="utf-8")
    start = src.index("const PERMISSION_MAP")
    block = src[start:src.index("};", start)]
    portal = dict(re.findall(r'"([a-z]+\.[a-z]+)":\s*"([a-z_]+:[a-z]+)"', block))
    assert portal == {k: v.value for k, v in KEY_TO_PERMISSION.items()}


def test_every_can_access_key_in_the_services_is_mapped() -> None:
    used = set()
    for path in (ROOT / "backend").rglob("*.py"):
        if "/tests/" in path.as_posix():
            continue
        used |= set(re.findall(r'can_access\(\s*"([^"]+)"', path.read_text(encoding="utf-8")))
    assert used, "expected the reports routes to use can_access"
    assert used <= set(KEY_TO_PERMISSION)
