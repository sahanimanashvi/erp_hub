"""Refresh-token rotation + reuse-detection tests (the security-critical path)."""

from __future__ import annotations

import pytest
from app.services.token_service import TokenService
from app.settings import get_settings
from skolar_common.exceptions import UnauthorizedError

from tests.conftest import FakeUser


@pytest.fixture
def svc(refresh_repo, user_repo):
    return TokenService(get_settings(), refresh_repo, user_repo)


@pytest.fixture
def user(user_repo):
    u = FakeUser(email="a@b.com")
    user_repo.by_id[u.id] = u
    user_repo.by_email[u.email] = u
    return u


async def test_rotate_issues_new_pair_and_revokes_old(svc, user, refresh_repo):
    refresh = await svc.create_refresh_token(user)
    access, new_refresh = await svc.rotate(refresh)

    assert access and new_refresh and new_refresh != refresh
    # There are now two stored tokens; the original is revoked and points forward.
    old = next(t for t in refresh_repo.by_jti.values() if t.replaced_by)
    assert old.revoked is True


async def test_reused_rotated_token_nukes_the_family(svc, user, refresh_repo):
    refresh = await svc.create_refresh_token(user)
    await svc.rotate(refresh)  # rotates → old token revoked with replaced_by set

    # Attacker replays the already-rotated token.
    with pytest.raises(UnauthorizedError):
        await svc.rotate(refresh)

    # Entire family revoked, including the legitimate new token.
    assert all(t.revoked for t in refresh_repo.by_jti.values())


async def test_access_token_cannot_be_used_as_refresh(svc, user):
    access = svc.create_access_token(user)
    with pytest.raises(UnauthorizedError):
        await svc.rotate(access)


async def test_revoke_refresh_is_idempotent_on_garbage(svc):
    await svc.revoke_refresh("not-a-token")  # must not raise


async def test_superadmin_gets_role_claim(svc, user_repo):
    admin = FakeUser(email="root@skolar.ai", is_superadmin=True)
    user_repo.by_id[admin.id] = admin
    from skolar_common.security import decode_token

    token = svc.create_access_token(admin)
    claims = decode_token(token, secret=get_settings().jwt_secret_key,
                          algorithms=[get_settings().jwt_algorithm])
    assert claims["role"] == "superadmin"
    assert claims["is_superadmin"] is True
