"""BUG-008: a school picked in the Topbar must not narrow the platform Dashboard.

The picker re-scopes the super admin's token to one school; /api/analytics/platform
forwarded it as it was, so payments summed that school's money while tenancy's
counts stayed platform-wide. The fan-out now goes out without the school.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.platform_scope import platform_token  # noqa: E402
from app.settings import get_settings  # noqa: E402
from skolar_common.auth import principal_from_claims  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from skolar_common.security import decode_token  # noqa: E402

S = get_settings()


def _claims(token: str) -> dict:
    return decode_token(token, secret=S.jwt_secret_key, algorithms=[S.jwt_algorithm])


def test_a_platform_token_is_passed_through_untouched():
    p = Principal(user_id="u1", role=Role.SUPERADMIN)
    assert platform_token(S, p, "original") == "original"


def test_a_school_scoped_super_admin_gets_the_same_identity_without_the_school():
    p = Principal(user_id="u1", role=Role.SUPERADMIN, school_id="sch-1", email="root@x.com")
    claims = _claims(platform_token(S, p, "scoped"))
    assert "sch" not in claims
    again = principal_from_claims(claims)
    assert again.is_superadmin
    assert (again.user_id, again.email, again.school_id) == ("u1", "root@x.com", None)


def test_never_widens_anyone_but_a_super_admin():
    p = Principal(user_id="u2", role=Role.PRINCIPAL, school_id="sch-1")
    with pytest.raises(PermissionError):
        platform_token(S, p, "scoped")
