from skolar_common.auth import principal_from_claims
from skolar_common.exceptions import UnauthorizedError
from skolar_common.rbac import Permission


def test_principal_from_identity_only_claims():
    p = principal_from_claims({"sub": "u1", "type": "access"})
    assert p.user_id == "u1"
    assert p.role is None
    assert p.school_id is None
    assert p.has_tenant_context is False
    assert p.has(Permission.SCHOOL_READ) is False


def test_principal_with_tenant_context():
    p = principal_from_claims(
        {"sub": "u1", "type": "access", "sch": "s1", "role": "principal"}
    )
    assert p.has_tenant_context is True
    assert p.has(Permission.SCHOOL_WRITE) is True


def test_superadmin_principal():
    p = principal_from_claims({"sub": "u1", "type": "access", "role": "superadmin"})
    assert p.is_superadmin is True
    assert p.has(Permission.MEMBERSHIP_MANAGE) is True


def test_refresh_token_rejected_as_access():
    import pytest

    with pytest.raises(UnauthorizedError):
        principal_from_claims({"sub": "u1", "type": "refresh"})


def test_role_none_when_absent_and_no_crash_on_bad_perm():
    p = principal_from_claims({"sub": "u1", "type": "access", "perms": ["bogus:perm"]})
    assert p.permissions == frozenset()
