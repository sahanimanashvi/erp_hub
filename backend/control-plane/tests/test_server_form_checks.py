"""Servers page: the add/edit form's values are checked, on the server as well.

QA found that a code of "Bad Code!" was only lowercased (the server refused it
on save, but with a raw regular expression for a message); that the primary's
own backend address passed the test, so one backend could be registered as a
second server; and that a port of 80109 was taken as an address that simply
did not answer.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from skolar_common.exceptions import ConflictError, ValidationError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app import cells  # noqa: E402
from app.api.routes import admin  # noqa: E402
from tests.test_server_probe import _DB  # noqa: E402

SUPER = Principal(user_id=str(uuid.uuid4()), role=Role.SUPERADMIN)


def _server(code: str, api_url: str, name: str | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid.uuid4(), code=code, name=name or code.title(), api_url=api_url, status="active"
    )


PRIMARY = _server("primary", "http://127.0.0.1:8010", "Primary")


# ─── the code ───────────────────────────────────────────────────────────────
@pytest.mark.parametrize("code", ["mumbai-2", "primary", "ab", "s1", "a" * 40])
def test_good_codes(code):
    assert admin._check_code(code) == code


@pytest.mark.parametrize(
    "code", ["bad code!", "Bad-code", "-mumbai", "a", "a" * 41, "mumbai_2", "mumbai.2", ""]
)
def test_bad_codes_are_refused_in_words(code):
    with pytest.raises(ValidationError) as err:
        admin._check_code(code)
    assert "lowercase letters, digits and hyphens" in err.value.message
    assert "^[" not in err.value.message  # a sentence, not the pattern


async def test_adding_with_a_bad_code_is_refused_before_anything_else():
    body = admin.DeploymentIn(code="bad code!", name="Bad", api_url="http://10.0.0.9:8000")
    with pytest.raises(ValidationError, match="lowercase letters"):
        await admin.add_deployment(body, SUPER, _DB())


# ─── the port ───────────────────────────────────────────────────────────────
@pytest.mark.parametrize(
    "url", ["http://127.0.0.1:80109", "http://10.0.0.1:0", "http://10.0.0.1:99999/", "http://10.0.0.1:abc"]
)
def test_impossible_ports_are_refused(url):
    with pytest.raises(ValidationError, match="port must be a number from 1 to 65535"):
        admin._check_url(url)


@pytest.mark.parametrize(
    "url", ["http://127.0.0.1:65535", "http://127.0.0.1:1", "http://10.0.0.1", "https://cell.example.com"]
)
def test_possible_ports_pass(url):
    assert admin._check_url(url) == url


# ─── one backend, one registration ─────────────────────────────────────────
@pytest.mark.parametrize(
    "a, b",
    [
        ("http://127.0.0.1:8010", "http://127.0.0.1:8010/"),
        ("http://127.0.0.1:8010", "http://localhost:8010"),
        ("http://127.0.0.1:8010", "http://[::1]:8010"),
        ("http://127.0.0.1:8010", "http://127.0.0.2:8010"),
        ("http://LOCALHOST:8010", "http://localhost:8010"),
        ("http://10.0.0.5", "http://10.0.0.5:80"),
        ("https://cell.example.com", "https://cell.example.com:443/"),
    ],
)
def test_same_backend_spelled_differently(a, b):
    assert admin._backend_of(a) == admin._backend_of(b)


@pytest.mark.parametrize(
    "a, b",
    [
        ("http://127.0.0.1:8010", "http://127.0.0.1:8011"),
        ("http://10.0.0.5:8000", "http://10.0.0.6:8000"),
        ("http://cell.example.com", "https://cell.example.com"),
        ("https://cells.example.com/mumbai", "https://cells.example.com/delhi"),
    ],
)
def test_different_backends(a, b):
    assert admin._backend_of(a) != admin._backend_of(b)


@pytest.fixture
def no_network(monkeypatch):
    async def probe(d, api_url):
        raise AssertionError("an address already registered must not be contacted")

    monkeypatch.setattr(cells, "probe", probe)


async def test_testing_the_primarys_address_fails(no_network):
    out = await admin.test_address(
        admin.ProbeIn(api_url="http://localhost:8010/"), SUPER, _DB([PRIMARY])
    )
    assert out["ok"] is False
    assert "already registered as Primary (primary)" in out["error"]


async def test_adding_the_primarys_address_is_refused():
    body = admin.DeploymentIn(code="mumbai-2", name="Mumbai 2", api_url="http://127.0.0.1:8010")
    with pytest.raises(ConflictError, match="already registered as Primary"):
        await admin.add_deployment(body, SUPER, _DB([PRIMARY]))


async def test_a_server_may_be_retested_at_its_own_address(monkeypatch):
    mumbai = _server("mumbai-2", "http://10.0.0.12:8000")

    async def dep(db, deployment_id):
        return mumbai

    async def probe(d, api_url):
        return {"ok": True, "key": "ok"}

    monkeypatch.setattr(admin, "_dep", dep)
    monkeypatch.setattr(cells, "probe", probe)
    out = await admin.test_address(
        admin.ProbeIn(api_url="http://10.0.0.12:8000/", deployment_id=str(mumbai.id)),
        SUPER,
        _DB([PRIMARY, mumbai]),
    )
    assert out["ok"] is True


async def test_moving_a_server_onto_anothers_address_is_refused(monkeypatch):
    mumbai = _server("mumbai-2", "http://10.0.0.12:8000")

    async def dep(db, deployment_id):
        return mumbai

    monkeypatch.setattr(admin, "_dep", dep)
    with pytest.raises(ConflictError, match="already registered as Primary"):
        await admin.update_deployment(
            str(mumbai.id),
            admin.DeploymentPatch(api_url="http://localhost:8010"),
            SUPER,
            _DB([PRIMARY, mumbai]),
        )
    assert mumbai.api_url == "http://10.0.0.12:8000"


async def test_a_duplicate_registered_earlier_can_still_be_edited(monkeypatch):
    # One added before this check existed. The edit form sends its address back
    # unchanged; refusing that would leave it impossible to rename or disable.
    dup = _server("qa-dup", "http://127.0.0.1:8010")

    async def dep(db, deployment_id):
        return dup

    async def out(db, d):
        return d

    monkeypatch.setattr(admin, "_dep", dep)
    monkeypatch.setattr(admin, "_dep_out", out)
    await admin.update_deployment(
        str(dup.id),
        admin.DeploymentPatch(name="Old duplicate", api_url="http://127.0.0.1:8010/"),
        SUPER,
        _DB([PRIMARY, dup]),
    )
    assert dup.name == "Old duplicate"


# ─── dedicated means one school ────────────────────────────────────────────
class _CountDB:
    """Answers the schools-on-a-server count with ``n``; records a delete."""

    def __init__(self, n: int):
        self.n = n
        self.deleted = []

    async def scalar(self, stmt):
        return self.n

    async def delete(self, obj):
        self.deleted.append(obj)

    async def flush(self):
        return None


def _shared(n_schools_name="Mumbai 2"):
    return SimpleNamespace(
        id=uuid.uuid4(), code="mumbai-2", name=n_schools_name, kind="shared",
        api_url="http://10.0.0.12:8000", status="active",
    )


@pytest.fixture
def as_server(monkeypatch):
    def use(d):
        async def dep(db, deployment_id):
            return d

        async def out(db, dd):
            return dd

        monkeypatch.setattr(admin, "_dep", dep)
        monkeypatch.setattr(admin, "_dep_out", out)
        return d

    return use


async def test_a_server_with_three_schools_cannot_be_called_dedicated(as_server):
    d = as_server(_shared())
    with pytest.raises(ConflictError, match="holds 3 schools; a dedicated server holds one"):
        await admin.update_deployment(
            str(d.id), admin.DeploymentPatch(kind="dedicated"), SUPER, _CountDB(3)
        )
    assert d.kind == "shared"


@pytest.mark.parametrize("n", [0, 1])
async def test_a_server_with_one_school_or_none_can_be_dedicated(as_server, n):
    d = as_server(_shared())
    await admin.update_deployment(
        str(d.id), admin.DeploymentPatch(kind="dedicated"), SUPER, _CountDB(n)
    )
    assert d.kind == "dedicated"


async def test_a_dedicated_server_takes_no_second_school(as_server):
    d = as_server(_shared())
    d.kind = "dedicated"
    body = admin.ProvisionIn(deployment_id=str(d.id), school={"slug": "x"}, admin={})
    with pytest.raises(ConflictError, match="dedicated to one school and already holds it"):
        await admin.provision(body, SUPER, _CountDB(1))


# ─── removing a server ─────────────────────────────────────────────────────
async def test_an_empty_server_can_be_removed(as_server):
    d = as_server(_shared())
    db = _CountDB(0)
    await admin.delete_deployment(str(d.id), SUPER, db)
    assert db.deleted == [d]


async def test_a_server_holding_schools_is_not_removed(as_server):
    d = as_server(_shared())
    db = _CountDB(2)
    with pytest.raises(ConflictError, match="holds 2 schools"):
        await admin.delete_deployment(str(d.id), SUPER, db)
    assert db.deleted == []


async def test_the_primary_is_not_removed(as_server):
    d = as_server(_shared())
    d.code = admin.get_settings().self_deployment_code
    db = _CountDB(0)
    with pytest.raises(admin.AppError, match="primary server can't be removed"):
        await admin.delete_deployment(str(d.id), SUPER, db)
    assert db.deleted == []


# ─── portal links ──────────────────────────────────────────────────────────
@pytest.mark.parametrize(
    "domain, scheme",
    [
        ("localhost:3000", "http"),
        ("127.0.0.1:3000", "http"),
        ("192.168.1.20", "http"),
        ("erp-web", "http"),
        ("s2.skolarbot.com", "https"),
        ("203.0.113.7", "https"),
    ],
)
def test_portal_links_use_http_only_on_a_local_domain(domain, scheme):
    d = SimpleNamespace(portal_urls=None, portal_domain=domain)
    urls = cells.portal_urls(d)
    assert urls["principal"] == f"{scheme}://{domain}/app"
    assert {u.split("://")[0] for u in urls.values()} == {scheme}
