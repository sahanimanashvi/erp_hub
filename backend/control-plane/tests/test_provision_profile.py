"""Add School through the control plane carries the school's place to its server.

The country, state, pincode and board the super admin typed start the school's
own profile on the school server (BUG-014, BUG-015). The control plane only
passes them on; an older request without them is sent exactly as before.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app.api.routes import admin  # noqa: E402
from app.models import Plan  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SUPER = Principal(user_id=str(uuid.uuid4()), role=Role.SUPERADMIN)
DEPLOYMENT = SimpleNamespace(id=uuid.uuid4(), code="primary", status="active", kind="shared")


class _DB:
    def __init__(self):
        self.added = []

    async def get(self, model, key):
        return SimpleNamespace(code=key, name=key, active=True) if model is Plan else None

    async def execute(self, _stmt):
        return SimpleNamespace(scalar_one_or_none=lambda: None)

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        return None


@pytest.fixture
def sent(monkeypatch):
    calls: list[dict] = []

    async def _call(d, method, path, *, actor=None, json=None):
        calls.append(json)
        return {"school": {"id": str(uuid.uuid4()), "slug": json["school"]["slug"],
                           "name": json["school"]["name"], "status": "trial"},
                "admin_email": "head@example.com", "profile_seeded": "profile" in json}

    async def _dep(db, _id):
        return DEPLOYMENT

    async def _push(*_a, **_k):
        return True

    async def _out(db, s, usage=None):
        return SimpleNamespace(model_dump=lambda **_k: {"slug": s.slug})

    monkeypatch.setattr(admin.cells, "call", _call)
    monkeypatch.setattr(admin, "_dep", _dep)
    monkeypatch.setattr(admin.directory, "push", _push)
    monkeypatch.setattr(admin, "_school_out", _out)
    monkeypatch.setattr(admin, "actor", lambda p: {"user_id": p.user_id})
    return calls


def _body(**kw) -> admin.ProvisionIn:
    return admin.ProvisionIn(
        deployment_id=str(DEPLOYMENT.id), plan_code="growth", subscription_status="trialing",
        school={"name": "Green Valley", "slug": "green-valley", "board": "cbse"},
        admin={"email": "head@example.com"}, **kw,
    )


async def test_the_profile_goes_to_the_school_server(sent):
    profile = {"country": "India", "state": "Kerala", "pincode": "682001", "board": "CBSE"}
    out = await admin.provision(_body(profile=profile), SUPER, _DB())
    assert sent[0]["profile"] == profile
    # The plan is the directory's; the board travels with the school as typed.
    assert sent[0]["school"] == {
        "name": "Green Valley", "slug": "green-valley", "board": "cbse", "plan": "growth",
    }
    assert out["profile_seeded"] is True


async def test_without_a_profile_the_request_is_as_before(sent):
    await admin.provision(_body(), SUPER, _DB())
    assert "profile" not in sent[0]


async def test_a_deleted_schools_slug_points_to_restoring_it(sent):
    # A deleted school is archived and keeps its slug; "already taken" alone sent
    # the operator looking for a school the directory did not list.
    from skolar_common.exceptions import ConflictError

    class _Taken(_DB):
        async def execute(self, _stmt):
            row = SimpleNamespace(status="archived", name="Old Valley")
            return SimpleNamespace(scalar_one_or_none=lambda: row)

    with pytest.raises(ConflictError, match="Old Valley, which was deleted"):
        await admin.provision(_body(), SUPER, _Taken())
    assert sent == []
