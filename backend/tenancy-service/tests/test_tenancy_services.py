"""Service-layer tests: school creation, membership rules, context switching."""

from __future__ import annotations

import uuid

import pytest
from app.schemas import MembershipCreate, SchoolCreate
from app.services.tenancy_service import ContextService, MembershipService, SchoolService
from app.settings import get_settings
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError
from skolar_common.rbac import Role
from skolar_common.security import decode_token

from tests.conftest import FakeAuthClient


# ---- SchoolService ----
async def test_create_school_with_principal_bootstrap(schools, memberships):
    svc = SchoolService(schools, memberships)
    principal_id = str(uuid.uuid4())
    school, membership = await svc.create(
        SchoolCreate(name="Delhi Public", slug="dps", admin_user_id=principal_id)
    )
    assert school.slug == "dps"
    assert membership is not None and membership.role == Role.PRINCIPAL.value


async def test_duplicate_slug_conflicts(schools, memberships):
    svc = SchoolService(schools, memberships)
    await svc.create(SchoolCreate(name="School A", slug="dps"))
    with pytest.raises(ConflictError):
        await svc.create(SchoolCreate(name="School B", slug="dps"))


# The slug becomes <slug>.skolarbot.com, so a school claiming a portal's label
# would take over that portal for every tenant. Nothing else can catch this:
# portal subdomains live in nginx config, not in the schools table.
@pytest.mark.parametrize("slug", ["app", "admin", "student", "staff", "parent"])
async def test_portal_slug_is_rejected(schools, memberships, slug):
    svc = SchoolService(schools, memberships)
    with pytest.raises(ConflictError, match="reserved"):
        await svc.create(SchoolCreate(name="Apex Public School", slug=slug))


@pytest.mark.parametrize("slug", ["www", "api", "mail", "cdn", "student-ai"])
async def test_infrastructure_slug_is_rejected(schools, memberships, slug):
    svc = SchoolService(schools, memberships)
    with pytest.raises(ConflictError, match="reserved"):
        await svc.create(SchoolCreate(name="Some School", slug=slug))


async def test_ordinary_slug_still_allowed(schools, memberships):
    svc = SchoolService(schools, memberships)
    school, _ = await svc.create(
        SchoolCreate(name="Apex Public School", slug="apex-public-school")
    )
    assert school.slug == "apex-public-school"


async def test_reserved_check_runs_before_uniqueness(schools, memberships):
    """A reserved slug must be refused even when no school holds it yet —
    otherwise the first claimant wins and the portal is already gone."""
    svc = SchoolService(schools, memberships)
    assert await schools.get_by_slug("app") is None
    with pytest.raises(ConflictError, match="reserved"):
        await svc.create(SchoolCreate(name="App Academy", slug="app"))


async def test_extra_reserved_from_env(schools, memberships, monkeypatch):
    """Ops can reserve a label for a planned portal without a deploy."""
    monkeypatch.setenv("RESERVED_SUBDOMAINS_EXTRA", "finance, hostel")
    svc = SchoolService(schools, memberships)
    with pytest.raises(ConflictError, match="reserved"):
        await svc.create(SchoolCreate(name="Finance School", slug="finance"))


# ---- MembershipService ----
async def test_add_member_by_email_resolves_user(schools, memberships):
    school = await schools.create(name="School A", slug="a")
    uid = str(uuid.uuid4())
    svc = MembershipService(memberships, schools,
                            FakeAuthClient({"t@a.com": uid}))
    m = await svc.add(school_id=str(school.id),
                      data=MembershipCreate(email="t@a.com", role=Role.TEACHER))
    assert m.role == "teacher" and str(m.user_id) == uid


async def test_add_member_duplicate_role_conflicts(schools, memberships):
    school = await schools.create(name="School A", slug="a")
    uid = str(uuid.uuid4())
    svc = MembershipService(memberships, schools, FakeAuthClient())
    await svc.add(school_id=str(school.id),
                  data=MembershipCreate(user_id=uid, role=Role.STUDENT))
    with pytest.raises(ConflictError):
        await svc.add(school_id=str(school.id),
                      data=MembershipCreate(user_id=uid, role=Role.STUDENT))


async def test_cannot_assign_superadmin_via_membership(schools, memberships):
    school = await schools.create(name="School A", slug="a")
    svc = MembershipService(memberships, schools, FakeAuthClient())
    with pytest.raises(ValueError):
        await svc.add(school_id=str(school.id),
                      data=MembershipCreate(user_id=str(uuid.uuid4()), role=Role.SUPERADMIN))


async def test_add_member_unknown_school(schools, memberships):
    svc = MembershipService(memberships, schools, FakeAuthClient())
    with pytest.raises(NotFoundError):
        await svc.add(school_id=str(uuid.uuid4()),
                      data=MembershipCreate(user_id=str(uuid.uuid4()), role=Role.TEACHER))


# ---- ContextService ----
async def test_context_switch_mints_scoped_token(schools, memberships):
    school = await schools.create(name="School A", slug="a")
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role="teacher")

    svc = ContextService(memberships, get_settings())
    token, role, ttl = await svc.switch(user_id=uid, school_id=str(school.id))

    claims = decode_token(token, secret=get_settings().jwt_secret_key,
                          algorithms=[get_settings().jwt_algorithm])
    assert role == "teacher"
    assert claims["sch"] == str(school.id)
    assert claims["role"] == "teacher"
    assert "user:read" in claims["perms"]  # teacher default perm
    assert ttl > 0


async def test_context_switch_without_membership_forbidden(schools, memberships):
    svc = ContextService(memberships, get_settings())
    with pytest.raises(ForbiddenError):
        await svc.switch(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()))


# ---- The tenant lifecycle actually blocks sign-in ----------------------------
# The portal's confirm dialog promises "their users won't be able to sign in
# until reactivated", and the Subscription tab says "Suspending blocks sign-in
# for everyone in this school". Neither was true: suspension and archiving were
# directory labels, and a suspended tenant's owner could still authenticate and
# context-switch into a fully scoped token. The scoped token is the only way into
# a school's data, so this is where the promise has to be kept.

@pytest.mark.parametrize("closed_status", ["suspended", "archived"])
async def test_a_closed_tenant_cannot_mint_a_scoped_token(schools, memberships, closed_status):
    school = await schools.create(name="School A", slug="a", status=closed_status)
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role="principal")

    svc = ContextService(memberships, get_settings())
    with pytest.raises(ForbiddenError):
        await svc.switch(user_id=uid, school_id=str(school.id), schools=schools)


async def test_a_superadmin_can_still_enter_a_closed_tenant(schools, memberships):
    """The operator must be able to work inside a school they have just
    suspended — to reactivate it, or to look at why it was suspended. Locking
    them out along with everyone else would make the action irreversible from
    the console that performed it."""
    school = await schools.create(name="School A", slug="a", status="suspended")
    token, role, _ = await ContextService(memberships, get_settings()).switch(
        user_id=str(uuid.uuid4()), school_id=str(school.id),
        is_superadmin=True, schools=schools,
    )
    assert role == "superadmin"
    claims = decode_token(token, secret=get_settings().jwt_secret_key,
                          algorithms=[get_settings().jwt_algorithm])
    assert claims["sch"] == str(school.id)


async def test_an_active_tenant_is_unaffected(schools, memberships):
    school = await schools.create(name="School A", slug="a", status="active")
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role="principal")
    _, role, _ = await ContextService(memberships, get_settings()).switch(
        user_id=uid, school_id=str(school.id), schools=schools,
    )
    assert role == "principal"


# ---- Identity survives the exchange -----------------------------------------
async def test_the_email_claim_is_carried_through_a_context_switch(schools, memberships):
    """Every action taken inside a school is audited against the person who took
    it, and the email is the only human-readable half of that. Dropping it during
    the token exchange is what left the platform audit trail attributing
    everything to "system"."""
    school = await schools.create(name="School A", slug="a")
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role="teacher")

    token, _, _ = await ContextService(memberships, get_settings()).switch(
        user_id=uid, school_id=str(school.id), email="head@school.edu",
    )
    claims = decode_token(token, secret=get_settings().jwt_secret_key,
                          algorithms=[get_settings().jwt_algorithm])
    assert claims["email"] == "head@school.edu"


# ---- The Add-School form's fields are persisted -----------------------------
async def test_a_trial_tenant_is_stored_as_trial(schools, memberships):
    """"Trial" was selectable on the onboarding form long before the record could
    hold it, so every tenant onboarded on trial was silently saved as active — a
    lifecycle control that did nothing."""
    school, _ = await SchoolService(schools, memberships).create(
        SchoolCreate(name="Trial School", slug="trial-school", status="trial"),
    )
    assert school.status == "trial"


async def test_contact_fields_are_persisted(schools, memberships):
    school, _ = await SchoolService(schools, memberships).create(
        SchoolCreate(
            name="Contactable", slug="contactable",
            phone="+91 98200 40001", city="Pune", address="14 Test Lane",
        ),
    )
    # The phone is kept as digits (BUG-017): the spaces typed are dropped.
    assert (school.phone, school.city, school.address) == ("+919820040001", "Pune", "14 Test Lane")
