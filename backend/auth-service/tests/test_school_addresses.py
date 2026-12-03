"""Every school at its own address (skolar_common.sites, app/site_binding.py).

A session made on green-valley.<domain> is tied to Green Valley: its tokens carry
bnd/site, a refresh keeps the tie, and it is refused on any other school's
address and on the administrators'. The administrators' address takes platform
administrators only, and they sign in nowhere else while this is on.
"""

from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace

import pytest
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import AuthSettings, get_settings
from app.site_binding import SchoolAtAddress, binding_for
from skolar_common import sites
from skolar_common.exceptions import UnauthorizedError
from skolar_common.security import decode_token
from skolar_common.sites import OTHER, Site, WrongSiteError, site_of_host

from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo

GV = str(uuid.uuid4())


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def on(monkeypatch):
    monkeypatch.setenv("SCHOOL_SUBDOMAINS", "1")
    monkeypatch.setenv("PORTAL_DOMAIN", "skolarbot.com")


# ── which address ────────────────────────────────────────────────────────────

@pytest.mark.parametrize(("host", "kind", "slug"), [
    ("green-valley.skolarbot.com", "school", "green-valley"),
    ("Green-Valley.SkolarBot.com.", "school", "green-valley"),
    ("green-valley.skolarbot.com:443", "school", "green-valley"),
    ("admin.skolarbot.com", "admin", None),
    ("skolarbot.com", "platform", None),
    ("www.skolarbot.com", "platform", None),   # reserved names are the platform's
    ("app.skolarbot.com", "platform", None),
    ("a.b.skolarbot.com", "other", None),      # deeper names are no school's
    ("evil-skolarbot.com", "other", None),
    ("127.0.0.1:8010", "other", None),
    ("", "other", None),
])
def test_site_of_host_on_the_live_domain(host, kind, slug):
    assert site_of_host(host, "skolarbot.com") == Site(kind, slug)


@pytest.mark.parametrize(("host", "kind", "slug"), [
    ("green-valley.localhost:3000", "school", "green-valley"),
    ("admin.localhost:3000", "admin", None),
    ("localhost:3000", "platform", None),
    # The API called directly, on another port: not the site at all.
    ("localhost:8010", "other", None),
    ("green-valley.localhost:8010", "other", None),
])
def test_site_of_host_on_a_local_setup(host, kind, slug):
    assert site_of_host(host, "localhost:3000") == Site(kind, slug)


def test_request_site_reads_the_forwarded_host_and_is_off_by_default(monkeypatch):
    req = SimpleNamespace(headers={"x-forwarded-host": "green-valley.skolarbot.com",
                                   "host": "127.0.0.1:8010"})
    monkeypatch.delenv("SCHOOL_SUBDOMAINS", raising=False)
    assert sites.request_site(req) == OTHER
    monkeypatch.setenv("SCHOOL_SUBDOMAINS", "1")
    monkeypatch.setenv("PORTAL_DOMAIN", "skolarbot.com")
    assert sites.request_site(req) == Site("school", "green-valley")
    # Without the proxy's header, the request's own Host.
    assert sites.request_site(SimpleNamespace(headers={"host": "admin.skolarbot.com"})) == Site("admin")


def test_origins(monkeypatch):
    monkeypatch.setenv("PORTAL_DOMAIN", "skolarbot.com")
    assert sites.school_origin("green-valley") == "https://green-valley.skolarbot.com"
    assert sites.admin_origin() == "https://admin.skolarbot.com"
    monkeypatch.setenv("PORTAL_DOMAIN", "localhost:3000")
    assert sites.school_origin("green-valley") == "http://green-valley.localhost:3000"


# ── who may sign in where ────────────────────────────────────────────────────

def _user(*, superadmin=False):
    return SimpleNamespace(id=uuid.uuid4(), is_superadmin=superadmin)


def _lookup(member=True, exists=True):
    async def lookup(slug, user_id):
        return SchoolAtAddress(id=GV, name="Green Valley", member=member) if exists else None
    return lookup


def test_a_member_is_tied_to_the_school_whose_address_they_used(on):
    tie = run(binding_for(_user(), Site("school", "green-valley"), _lookup()))
    assert tie == {"bnd": GV, "site": "green-valley"}


@pytest.mark.parametrize(("user", "site", "lookup", "says"), [
    (_user(), Site("school", "green-valley"), _lookup(member=False), "not part of Green Valley"),
    (_user(), Site("school", "nowhere"), _lookup(exists=False), "No school uses this address"),
    (_user(superadmin=True), Site("school", "green-valley"), _lookup(), "admin.skolarbot.com"),
    (_user(superadmin=True), Site("platform"), _lookup(), "admin.skolarbot.com"),
    (_user(), Site("admin"), _lookup(), "platform's administrators"),
])
def test_refused_addresses_say_where_to_go(on, user, site, lookup, says):
    with pytest.raises(WrongSiteError) as e:
        run(binding_for(user, site, lookup))
    assert says in e.value.message


@pytest.mark.parametrize(("user", "site"), [
    (_user(superadmin=True), Site("admin")),
    (_user(), Site("platform")),
    (_user(), OTHER),
    (_user(superadmin=True), OTHER),   # the API called directly: unchanged
])
def test_untied_sessions(on, user, site):
    assert run(binding_for(user, site, _lookup())) is None


# ── tokens carry the tie, and a refresh keeps it ─────────────────────────────

def _service():
    users, refresh = FakeUserRepo(), FakeRefreshRepo()
    s = get_settings()
    svc = AuthService(users=users, tokens=TokenService(s, refresh, users),
                      otp=OtpService(FakeRedis()), oauth=OAuthService(s, verifiers={}))
    return svc, users, refresh


def _claims(token):
    s = get_settings()
    return decode_token(token, secret=s.jwt_secret_key, algorithms=[s.jwt_algorithm])


TIE = {"bnd": GV, "site": "green-valley"}


async def _tied_pair():
    svc, users, refresh = _service()
    user = await users.create(email="head@gv.edu")
    access, ref = await svc.issue_pair(user, binding=TIE)
    return svc, user, refresh, access, ref


def test_both_tokens_carry_the_tie():
    _, _, _, access, ref = run(_tied_pair())
    for t in (access, ref):
        assert {k: _claims(t)[k] for k in ("bnd", "site")} == TIE


def test_a_tied_session_stays_tied_on_its_own_address_and_off_the_site():
    async def go():
        svc, _, _, _, ref = await _tied_pair()
        for site in (Site("school", "green-valley"), Site("platform"), OTHER):
            access, ref = await svc.tokens.rotate(ref, site=site)
            assert _claims(access)["site"] == "green-valley" and _claims(ref)["bnd"] == GV
    run(go())


@pytest.mark.parametrize("site", [Site("school", "blue-hills"), Site("admin")])
def test_a_tied_session_is_refused_elsewhere_and_not_spent(site):
    async def go():
        svc, _, refresh, _, ref = await _tied_pair()
        with pytest.raises(UnauthorizedError):
            await svc.tokens.rotate(ref, site=site)
        # Still good where it belongs: the refusal did not revoke it.
        await svc.tokens.rotate(ref, site=Site("school", "green-valley"))
    run(go())


def test_an_untied_session_renewed_on_a_schools_address_becomes_tied():
    async def go():
        svc, users, refresh = _service()
        user = await users.create(email="head@gv.edu")
        _, ref = await svc.issue_pair(user)
        seen = []

        async def binder(u, site):
            seen.append((u.id, site))
            return TIE

        access, new_ref = await svc.tokens.rotate(
            ref, site=Site("school", "green-valley"), binder=binder,
        )
        assert seen == [(user.id, Site("school", "green-valley"))]
        assert _claims(access)["bnd"] == GV and _claims(new_ref)["site"] == "green-valley"

        # A refusal leaves the presented token as it was.
        async def refuse(u, site):
            raise WrongSiteError("not part of it")

        _, other = await svc.issue_pair(user)
        with pytest.raises(WrongSiteError):
            await svc.tokens.rotate(other, site=Site("school", "blue-hills"), binder=refuse)
        await svc.tokens.rotate(other, site=OTHER)
    run(go())


def test_the_credentials_email_links_to_the_schools_own_page(on):
    s = AuthSettings(_env_file=None, portal_domain="skolarbot.com")
    assert s.login_page_url("green-valley") == "https://green-valley.skolarbot.com/login"
    assert s.login_page_url() == "https://skolarbot.com/login"


def test_off_the_email_keeps_the_shared_sign_in(monkeypatch):
    monkeypatch.delenv("SCHOOL_SUBDOMAINS", raising=False)
    s = AuthSettings(_env_file=None, portal_domain="skolarbot.com")
    assert s.login_page_url("green-valley") == "https://skolarbot.com/login"
