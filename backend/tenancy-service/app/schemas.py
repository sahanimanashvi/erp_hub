"""Pydantic contracts for tenancy-service."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from skolar_common.rbac import Role

# Plans are defined centrally (control plane); a code is any short slug.
_PLAN = r"^[a-z0-9][a-z0-9_-]{1,15}$"
_STATUS = r"^(active|trial|suspended|archived)$"
# A content-bank board code ("cbse", "cisce", "mh-sb"): what schools.board holds
# and erp-service's content-context PUT /board accepts.
_BOARD = r"^[a-z0-9][a-z0-9-]{1,31}$"


def _phone_digits(v: str | None, *, low: int, high: int) -> str | None:
    """A phone as digits with an optional leading +; spaces and dashes dropped.

    Letters used to be stored as typed ("98765abcde"), so a school's contact
    number could be anything at all (BUG-017)."""
    if v is None:
        return None
    t = "".join(v.split()).replace("-", "")
    if not t:
        return None
    digits = t[1:] if t.startswith("+") else t
    if not digits.isdigit() or not (low <= len(digits) <= high):
        raise ValueError(f"Enter the phone as {low} to {high} digits (a + in front is allowed).")
    return t


# ---- Schools ----
class SchoolCreate(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-z0-9-]+$")
    plan: str = Field(default="basic", pattern=_PLAN)
    # A tenant may be onboarded on trial rather than live. The Add-School form
    # offered this choice long before the record could hold it, so every "Trial"
    # tenant was silently stored as active.
    status: str = Field(default="active", pattern=_STATUS)
    phone: str | None = Field(default=None, max_length=32)
    city: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=500)
    # School or college: decides which ERP the institution's portals show.
    institution_type: str = Field(default="school", pattern=r"^(school|college)$")
    # The board it teaches, as a content-bank code; unset when the bank has none.
    board: str | None = Field(default=None, pattern=_BOARD)
    # Optional: the user who becomes the school's first ADMIN (bootstrap).
    admin_user_id: str | None = None
    admin_email: EmailStr | None = None

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        # The Add School form's contact mobile: 10 digits, or 11-12 with a
        # country code in front.
        return _phone_digits(v, low=10, high=12)


class SchoolProfileSeed(BaseModel):
    """What Add School knows of the school's place and board beyond the school
    record itself, kept in the school's own profile (the ERP's ``general``
    setting, Setup > General) so the principal finds it filled in. Checked in
    app/school_profile.py by the rules that page's API applies."""

    country: str = Field(default="India", min_length=2, max_length=80)
    state: str | None = Field(default=None, max_length=80)
    pincode: str | None = Field(default=None, max_length=12)
    # The profile's "Affiliation board", one of the School Profile's own choices.
    board: str | None = Field(default=None, max_length=32)
    # The logo picked on Add School, as Setup > General stores its own upload:
    # an inline image data URL (``logoUrl``) and the file's name (``logoName``).
    # It used to stay in the super admin's browser, so the school never saw it.
    # The shape and size are checked in app/school_profile.py; this cap only
    # keeps an absurd body out.
    logo_url: str | None = Field(default=None, max_length=2_000_000)
    logo_name: str | None = Field(default=None, max_length=255)


class SchoolUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    # Super admin only (the route enforces it): switches the ERP the portals show.
    institution_type: str | None = Field(default=None, pattern=r"^(school|college)$")
    status: str | None = Field(default=None, pattern=_STATUS)
    plan: str | None = Field(default=None, pattern=_PLAN)
    phone: str | None = Field(default=None, max_length=32)
    city: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=500)
    # A content-bank code, or "" to unset it.
    board: str | None = Field(default=None, pattern=r"^([a-z0-9][a-z0-9-]{1,31})?$")

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        # Wider than at creation: the principal's School Profile saves its own
        # phone here, and outside India that is 7 to 15 digits (setting_rules).
        return _phone_digits(v, low=7, high=15)


class SchoolOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    slug: str
    status: str
    plan: str
    phone: str | None = None
    city: str | None = None
    address: str | None = None
    institution_type: str = "school"
    board: str | None = None
    created_at: datetime | None = None
    # Derived, never stored: the principal who owns the tenant and how many
    # people hold a role in it. Both are computable from memberships, and both
    # used to be read from a per-browser localStorage blob — so every tenant not
    # created in that browser showed "—".
    owner_email: str | None = None
    owner_name: str | None = None
    members: int | None = None
    # ERP modules the control plane's plan gives this school (skolar_common.modules);
    # null = every module. Read by the Module Adoption report.
    modules: list[str] | None = None


# Super Admin: provision a school's leadership account (creates the login +
# membership). Defaults to Principal — the head of the school who runs its ERP.
class SchoolAdminCreate(BaseModel):
    email: EmailStr
    # Omitted → a readable temporary one is generated and emailed, the same way
    # a principal adding a teacher works. Super Admin no longer has to invent a
    # password and pass it on out of band.
    password: str | None = Field(default=None, min_length=8, max_length=128)
    full_name: str | None = Field(default=None, max_length=255)
    role: Role = Role.PRINCIPAL



class ActivityLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    actor_email: str | None
    action: str
    target_type: str | None
    target_id: str | None
    detail: dict | None
    created_at: datetime


class ActivityStats(BaseModel):
    """Whole-log figures for the Security page's cards."""
    total: int              # every recorded event
    today: int              # events since the reader's midnight
    actors: int             # distinct actor emails
    areas: int              # distinct action prefixes ("school", "auth", ...)


class PlatformStats(BaseModel):
    schools: int            # live tenants (archived excluded)
    active_schools: int
    archived_schools: int = 0
    members: int            # memberships
    people: int = 0         # distinct humans holding at least one membership


# ---- Platform settings ----
class PlatformSettingIn(BaseModel):
    """The value half of a platform setting.

    The object is validated against the field list the key declares (see
    ``api/routes/platform.py``) rather than stored as-is, so a typo cannot
    become a setting nobody reads.

    ``if_unmodified_since`` is the ``updated_at`` the caller last read. Sending
    it turns a concurrent edit into a 409 instead of a silent overwrite; leaving
    it unset keeps last-write-wins for callers that do not track it.
    """

    value: dict
    if_unmodified_since: datetime | None = None


class PlatformSettingOut(BaseModel):
    key: str
    value: dict
    updated_at: datetime | None = None


# ---- Memberships ----
_ASSIGNABLE = {
    Role.PRINCIPAL, Role.TEACHER, Role.PARENT, Role.STUDENT, Role.TUTOR,
    Role.ACCOUNTANT, Role.HR, Role.STAFF,
}


class MembershipCreate(BaseModel):
    # Provide exactly one of user_id / email to identify the person.
    user_id: str | None = None
    email: EmailStr | None = None
    role: Role

    def assignable_role(self) -> Role:
        if self.role not in _ASSIGNABLE:
            raise ValueError("Role cannot be assigned via membership API")
        return self.role


class MembershipOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    user_id: str
    school_id: str
    role: str
    status: str
    # Resolved from auth-service so a member list can name a person rather than
    # showing eight characters of a uuid. Absent when the login has been deleted.
    email: str | None = None
    full_name: str | None = None


class SchoolAdminProvisioned(MembershipOut):
    """What Super Admin gets back after onboarding a school's principal.

    ``emailed`` says whether the credentials mail actually went out, so the UI
    can tell the operator to pass the password on by hand when it did not.
    ``existed`` means the email already had a login: their password was left
    alone, so they sign in with the one they already have.
    """

    temp_password: str | None = None
    emailed: bool = False
    existed: bool = False


class MyMembershipOut(BaseModel):
    """A membership plus the school's display info, for the context picker."""
    school_id: str
    school_name: str
    school_slug: str
    role: str
    # The membership's usable status. A membership in a suspended or archived
    # tenant reports that tenant's status, so a portal filtering on "active"
    # refuses the sign-in rather than admitting someone to a closed school.
    status: str
    school_status: str = "active"
    # ERP modules the school's plan includes (skolar_common.modules); null =
    # every module. The portals hide the pages of the ones left out.
    modules: list[str] | None = None
    # "school" or "college": which ERP the portal shows for this membership.
    institution_type: str = "school"


# ---- Context switch ----
class ContextSwitchRequest(BaseModel):
    school_id: str
    # A user can hold more than one role in the same school (e.g. a principal who
    # is also enrolled as a student in a demo). The portal passes the role of the
    # membership the user picked so we mint a token for exactly that role, instead
    # of guessing when the (user, school) pair is ambiguous.
    role: str | None = None


class ScopedTokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    school_id: str
    role: str


class ImpersonateRequest(BaseModel):
    """"Log in as": whose portal to open. ``staff_id`` (the Employee Search row)
    is what the principal portal sends; the login behind it is found, and linked
    if the teacher has not signed in yet. ``user_id`` names a login directly."""
    staff_id: str | None = None
    # From the Students list: opens the student portal; student logins only.
    student_id: str | None = None
    user_id: str | None = None


class ImpersonatedUserOut(BaseModel):
    """The opened login, in the shape the portals keep as their signed-in user."""
    id: str
    email: str | None = None
    full_name: str | None = None
    is_active: bool = True
    is_verified: bool = True
    is_superadmin: bool = False
    auth_provider: str = "local"


class ImpersonationOut(BaseModel):
    """A finished session for the teacher portal: token, who, and which school.

    No refresh token, on purpose: the session ends when ``expires_in`` runs out.
    """
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: ImpersonatedUserOut
    school: MyMembershipOut
    impersonator_email: str | None = None


class MessageOut(BaseModel):
    message: str
