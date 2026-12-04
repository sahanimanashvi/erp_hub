"""Auth HTTP routes. Thin controllers: validate → call service → shape response.

Mounted at /api/auth so the gateway can forward /api/auth/* transparently.
"""

from __future__ import annotations

from datetime import UTC, datetime
from urllib.parse import urlencode

import structlog
from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response, status
from pydantic import BaseModel, EmailStr, Field
from skolar_common import sites
from skolar_common.database import enter_platform_scope
from skolar_common.exceptions import ForbiddenError, NotFoundError, UnauthorizedError
from skolar_common.ratelimit import FailureLimiter, RateLimiter
from skolar_common.rbac import Principal
from skolar_common.security import hash_password
from sqlalchemy import text

from app.api.cookies import REFRESH_COOKIE, clear_auth_cookies, set_auth_cookies
from app.api.deps import (
    current_principal,
    get_auth_service,
    get_redis,
    get_session,
    get_session_factory,
)
from app.repositories import UserRepository
from app.schemas import (
    ChangePasswordRequest,
    LoginByIdRequest,
    LoginRequest,
    MessageOut,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
    TwoFactorChallenge,
    TwoFactorLogin,
    TwoFactorSetupOut,
    TwoFactorSetupRequest,
    UserOut,
)
from app.services import two_factor
from app.services.audit import record_auth_event, record_auth_event_isolated
from app.services.auth_service import AuthService
from app.services.email import send_password_reset_link_email
from app.services.password_reset import (
    RESET_TTL_SECONDS,
    PasswordResetService,
    password_fingerprint,
)
from app.settings import AuthSettings, get_settings
from app.site_binding import binding_for, db_lookup

router = APIRouter(prefix="/api/auth", tags=["auth"])
_log = structlog.get_logger("auth.routes")

# Credential endpoints are attack surfaces.
#
# Sign-in used to be capped at 5 requests a minute per IP, successes included.
# That is what put "Rate limit exceeded" on the demo screen — a visitor opening
# four portals in a row, every password correct — and it would lock out a
# school whose staff all sign in from one Wi-Fi at 8am. Guessing is what needs
# stopping, so wrong passwords are what is counted (see FailureLimiter): 20 per
# IP in 5 minutes, 10 per account in 15. The flood cap stays, far above what
# people signing in ever reach, for scripts hammering the route.
#
# "Per account" means per LOGIN (``_strike_key``): /login (email) and
# /login-by-id (school ID) used to keep separate counts, an email key and an
# ``id:<school>/<code>`` key, so the same login had 10 guesses on each route.
_login_limit = RateLimiter(times=60, seconds=60, scope="login")
_login_failures = FailureLimiter(
    scope="login", ip_failures=20, ip_seconds=300,
    account_failures=10, account_seconds=900,
)
_register_limit = RateLimiter(times=3, seconds=60, scope="register")
_forgot_limit = RateLimiter(times=3, seconds=60, scope="forgot")
# Guessing a 256-bit token is hopeless, but a script hammering the route is not
# something to serve at full speed either.
_reset_limit = RateLimiter(times=10, seconds=60, scope="reset")


def _strike_key(user, typed: str) -> str:
    """Which wrong-password count a sign-in attempt goes on.

    The login itself when what was typed finds one, so its count is the same
    whichever way in is used. What was typed when it finds none, so guesses at
    a name that has no login are limited the same way, and a 429 says nothing
    about whether the login exists.
    """
    return f"user:{user.id}" if user is not None else typed


async def optional_principal(request: Request) -> Principal | None:
    """The caller, when they present a valid token — otherwise None.

    Sign-out must work from a session whose access token has already lapsed, so
    this cannot be ``current_principal``: that raises, and a 401 on logout would
    strand the user with cookies still set. We take the identity when it is
    there so the audit row names someone, and record nothing when it is not.
    """
    header = request.headers.get("authorization") or ""
    if not header.lower().startswith("bearer "):
        return None
    try:
        from skolar_common.auth import principal_from_claims
        from skolar_common.security import decode_token

        settings = get_settings()
        claims = decode_token(header[7:], secret=settings.jwt_secret_key,
                              algorithms=[settings.jwt_algorithm])
        return principal_from_claims(claims)
    except Exception:  # noqa: BLE001 — an unreadable token is simply "unknown"
        return None


def _pair(access: str, refresh: str, settings: AuthSettings) -> TokenPair:
    return TokenPair(
        access_token=access, refresh_token=refresh,
        expires_in=settings.access_token_expire_minutes * 60,
    )


def _require_self_signup(settings: AuthSettings = Depends(get_settings)) -> None:
    """Self-registration is off unless ALLOW_SELF_SIGNUP=1.

    No client calls it, and it verifies no email: anyone could register a
    future principal's address first, and school provisioning then reuses that
    existing login — handing the school to whoever registered it. Accounts are
    created by provisioning instead. Checked before the rate limiter, so a
    switched-off route is simply not there.
    """
    if not settings.allow_self_signup:
        raise NotFoundError("Not Found")


@router.post("/register", response_model=TokenPair, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(_require_self_signup), Depends(_register_limit)])
async def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    user = await svc.register(email=body.email, password=body.password, full_name=body.full_name)
    access, refresh = await svc.issue_pair(user)
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return _pair(access, refresh, settings)


@router.post("/login", response_model=TokenPair | TwoFactorChallenge,
             dependencies=[Depends(_login_limit)])
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair | TwoFactorChallenge:
    # Both outcomes are recorded. Without this the platform audit trail covered
    # administrative actions only, so an investigation could see a tenant being
    # archived but never who signed in to do it, and a password-guessing run
    # against the highest-privilege account left no trace at all.
    #
    # The attempt is counted before the password is checked (FailureLimiter).
    account = _strike_key(await svc.users.get_by_email(body.email), body.email)
    await _login_failures.attempt(request, account=account)
    try:
        user = await svc.authenticate(email=body.email, password=body.password)
    except Exception:
        # In its own transaction: the 401 about to be raised would roll back
        # anything written through the request session, erasing the very record
        # of the rejection. Verified — without this, a wrong password left no
        # trace at all.
        await record_auth_event_isolated(
            get_session_factory(), action="auth.login_failed",
            email=body.email, request=request,
        )
        raise
    await _login_failures.succeeded(request, account=account)
    # The right password, on an address this account may not use (another
    # school's, or the administrators'): refused with where to go instead.
    binding = await binding_for(user, sites.request_site(request), db_lookup(session))
    if two_factor.needed(user, require_admin=settings.admin_require_2fa):
        return await _second_factor_challenge(user, binding, request, session, settings)
    access, refresh = await svc.issue_pair(user, binding=binding)
    await record_auth_event(
        session, action="auth.login", email=user.email, user_id=str(user.id),
        request=request, detail={"superadmin": bool(user.is_superadmin),
                                 **({"site": binding["site"]} if binding else {})},
    )
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return _pair(access, refresh, settings)


async def _second_factor_challenge(user, binding, request, session,
                                   settings: AuthSettings) -> TwoFactorChallenge:
    """A right password for an account that also needs its authenticator code."""
    setup = not two_factor.is_on(user)
    await record_auth_event(
        session, action="auth.login_password_ok", email=user.email, user_id=str(user.id),
        request=request, detail={"second_factor": "setup" if setup else "pending"},
    )
    return TwoFactorChallenge(
        challenge=two_factor.challenge(user, settings, binding), setup=setup,
        expires_in=int(two_factor.CHALLENGE_TTL.total_seconds()),
    )


@router.post("/2fa/setup", response_model=TwoFactorSetupOut, dependencies=[Depends(_login_limit)])
async def second_factor_setup(
    body: TwoFactorSetupRequest,
    svc: AuthService = Depends(get_auth_service),
    settings: AuthSettings = Depends(get_settings),
) -> TwoFactorSetupOut:
    """A new authenticator secret for an account signing in without one.

    Only for a setup challenge, and never over an authenticator already in
    force: a password alone must not be able to replace it.
    """
    claims = two_factor.read_challenge(body.challenge, settings)
    user = await svc.users.get_by_id(claims["sub"])
    if not claims.get("setup") or user is None or not user.is_active or two_factor.is_on(user):
        raise UnauthorizedError(two_factor.EXPIRED)
    secret = two_factor.new_secret()
    user.totp_secret = two_factor.seal(secret, settings.jwt_secret_key)
    user.totp_last_step = None
    return TwoFactorSetupOut(
        secret=secret, otpauth_uri=two_factor.otpauth_uri(secret, user.email),
        account=user.email, issuer=two_factor.ISSUER,
    )


@router.post("/login/2fa", response_model=TokenPair, dependencies=[Depends(_login_limit)])
async def login_second_factor(
    body: TwoFactorLogin,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    """The authenticator code that finishes a sign-in the password started."""
    claims = two_factor.read_challenge(body.challenge, settings)
    account = f"2fa:{claims['sub']}"
    # Counted before the code is checked, so codes sent at once cannot all
    # slip in under the limit (FailureLimiter); and a challenge takes a few
    # codes only (two_factor.CHALLENGE_ATTEMPTS).
    await _login_failures.attempt(request, account=account)
    await two_factor.spend_attempt(getattr(request.app.state, "redis", None), claims)
    user = await svc.users.get_by_id(claims["sub"])
    usable = user is not None and user.is_active and (two_factor.is_on(user) or claims.get("setup"))
    secret = two_factor.unseal(user.totp_secret, settings.jwt_secret_key) if usable else None
    step = (two_factor.matching_step(secret, body.code, after=user.totp_last_step)
            if secret else None)
    # The code is spent with a compare-and-set: another request may have used
    # it since this one read the row (UserRepository.claim_totp_step).
    if step is not None and not await svc.users.claim_totp_step(user, step):
        step = None
    if step is None:
        await record_auth_event_isolated(
            get_session_factory(), action="auth.2fa_failed",
            email=user.email if user else None, request=request,
        )
        raise UnauthorizedError(
            "That code did not match. Check the time on your phone and use the newest code."
        )
    await _login_failures.succeeded(request, account=account)
    switched_on = not two_factor.is_on(user)
    if switched_on:
        user.totp_enabled_at = datetime.now(UTC)
    binding = two_factor.binding_of(claims)
    access, refresh = await svc.issue_pair(user, binding=binding, second_factor=True)
    await record_auth_event(
        session, action="auth.login", email=user.email, user_id=str(user.id), request=request,
        detail={"superadmin": bool(user.is_superadmin), "second_factor": "totp",
                **({"2fa_switched_on": True} if switched_on else {}),
                **({"site": binding["site"]} if binding else {})},
    )
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return _pair(access, refresh, settings)


# Resolve a school-scoped ID to the auth user behind it.
#
# Students and staff live in the tenant tables with row-level security on, and
# a person signing in has no session yet — so there is no school context to
# filter by and RLS would hide every row. The lookup therefore runs with
# bypass_rls, but it is still tightly bounded: the school is pinned by its
# globally unique slug first, and only that school's rows are considered.
_RESOLVE_SQL = text("""
    SELECT p.user_id
      FROM schools s
      JOIN (
            SELECT school_id, admission_no AS code, user_id FROM students
            UNION ALL
            SELECT school_id, employee_no  AS code, user_id FROM staff
           ) AS p ON p.school_id = s.id
     WHERE lower(s.slug) = lower(:school_code)
       AND lower(p.code) = lower(:code)
     LIMIT 2
""")


@router.post("/login-by-id", response_model=TokenPair | TwoFactorChallenge,
             dependencies=[Depends(_login_limit)])
async def login_by_id(
    body: LoginByIdRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair | TwoFactorChallenge:
    """Sign in with a school code and an admission / employee number.

    Every failure returns the same message on purpose. Saying "no such school"
    or "that ID has no login" would let anyone enumerate a school's roll numbers
    from the login screen.
    """
    generic = UnauthorizedError("Those details did not match an account")
    site = sites.request_site(request)
    # On a school's own address, only that school's IDs sign in.
    elsewhere = site.kind == "school" and body.school_code.strip().lower() != site.slug
    user_id = None if elsewhere else await _user_id_for(body, session)
    # The same count as the login's email sign-in (_strike_key), taken before
    # the password is checked.
    account = (f"user:{user_id}" if user_id is not None
               else f"id:{body.school_code.strip()}/{body.user_id.strip()}")
    await _login_failures.attempt(request, account=account)
    user = await _check_by_id(user_id, body, session, svc, generic)
    await _login_failures.succeeded(request, account=account)

    binding = await binding_for(user, site, db_lookup(session))
    if two_factor.needed(user, require_admin=settings.admin_require_2fa):
        return await _second_factor_challenge(user, binding, request, session, settings)
    access, refresh = await svc.issue_pair(user, binding=binding)
    await record_auth_event(
        session, action="auth.login", email=user.email, user_id=str(user.id),
        request=request, detail={"method": "school_id"},
    )
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return _pair(access, refresh, settings)


async def _user_id_for(body: LoginByIdRequest, session):
    """The login behind a school ID, or None. Nothing about it is checked yet."""
    await enter_platform_scope(session)
    rows = (
        await session.execute(
            _RESOLVE_SQL,
            {"school_code": body.school_code.strip(), "code": body.user_id.strip()},
        )
    ).all()
    # Two hits means the same code exists as both a student and a staff number
    # in one school. Refuse rather than guess which person is signing in.
    if len(rows) != 1 or rows[0][0] is None:
        return None
    return rows[0][0]


async def _check_by_id(user_id, body: LoginByIdRequest, session, svc: AuthService,
                       generic: UnauthorizedError):
    """The school ID's account, with its password checked — or `generic`."""
    if user_id is None:
        hash_password("dummy")  # burn a hash cycle, same as the email path
        raise generic

    user = await UserRepository(session).get_by_id(user_id)
    if user is None or user.hashed_password is None or not user.is_active:
        hash_password("dummy")
        raise generic

    # Reuse the email path's verification so both routes age together.
    try:
        return await svc.authenticate(email=user.email, password=body.password)
    except UnauthorizedError:
        raise generic from None


@router.post("/refresh", response_model=TokenPair)
async def refresh(
    body: RefreshRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    token = body.refresh_token or request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise UnauthorizedError("Missing refresh token")
    lookup = db_lookup(session)

    async def binder(user, site):
        return await binding_for(user, site, lookup)

    access, new_refresh = await svc.tokens.rotate(
        token, site=sites.request_site(request), binder=binder,
    )
    set_auth_cookies(response, access=access, refresh=new_refresh, settings=settings,
                     request=request)
    return _pair(access, new_refresh, settings)


@router.post("/logout", response_model=MessageOut)
async def logout(
    body: RefreshRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    principal: Principal | None = Depends(optional_principal),
) -> MessageOut:
    token = body.refresh_token or request.cookies.get(REFRESH_COOKIE)
    if token:
        await svc.tokens.revoke_refresh(token)
    if principal is not None:
        await record_auth_event(
            session, action="auth.logout", email=principal.email,
            user_id=principal.user_id, request=request,
        )
    clear_auth_cookies(response)
    return MessageOut(message="Logged out")


@router.get("/me", response_model=UserOut)
async def me(
    principal: Principal = Depends(current_principal),
    session=Depends(get_session),
) -> UserOut:
    user = await UserRepository(session).get_by_id(principal.user_id)
    if user is None:
        raise NotFoundError("User not found")
    return UserOut(id=str(user.id), email=user.email, full_name=user.full_name,
                   is_active=user.is_active, is_verified=user.is_verified,
                   is_superadmin=user.is_superadmin, auth_provider=user.auth_provider)


@router.post("/change-password", response_model=MessageOut)
async def change_password(
    body: ChangePasswordRequest,
    principal: Principal = Depends(current_principal),
    session=Depends(get_session),
    svc: AuthService = Depends(get_auth_service),
) -> MessageOut:
    # A "Log in as" session is the principal looking at a teacher's portal, not
    # the teacher: it never sets their password. On a login with no password
    # (a Google or Microsoft sign-in) nothing else would have stopped it, and
    # 30 minutes in someone's portal became their password.
    if principal.impersonator:
        raise ForbiddenError(
            "This session was opened with \"Log in as\". Only the person "
            "themselves can change their password."
        )
    user = await UserRepository(session).get_by_id(principal.user_id)
    if user is None:
        raise NotFoundError("User not found")
    await svc.change_password(user=user, current=body.current_password, new=body.new_password)
    return MessageOut(message="Password changed. Please sign in again.")


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    new_password: str = Field(min_length=8, max_length=128)


_FORGOT_REPLY = "If an account exists for that email, a link to reset the password is on its way."
_RESET_INVALID = "This reset link is invalid or has expired. Ask for a new one."


@router.post("/forgot-password", response_model=MessageOut, dependencies=[Depends(_forgot_limit)])
async def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    background: BackgroundTasks,
    svc: AuthService = Depends(get_auth_service),
    redis=Depends(get_redis),
    settings: AuthSettings = Depends(get_settings),
) -> MessageOut:
    """Email a single-use link to choose a new password. Changes nothing yet.

    Same reply whether or not the address has an account, and whether or not a
    mail went out, so the form cannot be used to find out who is registered.
    And the same time to reply: the link is made and mailed after the reply
    (``_send_reset_link``). Waiting for the mail only when the address had an
    account made the answer take visibly longer for a registered address.
    Limited per IP (the dependency) and per address (``allow_request``).

    Platform super admins are left out on purpose: the account that runs every
    school is recovered by an operator on the server, not by whoever can read
    its mailbox.
    """
    generic = MessageOut(message=_FORGOT_REPLY)
    email = str(body.email).strip().lower()
    resets = PasswordResetService(redis)
    if not await resets.allow_request(email):
        return generic
    user = await svc.users.get_by_email(email)
    if user is None or not user.is_active or user.is_superadmin:
        return generic
    # On a school's own address, the reset page is that address's too.
    site = sites.request_site(request)
    page = (f"{sites.school_origin(site.slug)}/reset-password" if site.kind == "school"
            else settings.reset_page_url())
    background.add_task(
        _send_reset_link, resets=resets, settings=settings, request=request, page=page,
        user_id=user.id, email=user.email, hashed_password=user.hashed_password,
    )
    return generic


async def _send_reset_link(*, resets: PasswordResetService, settings: AuthSettings,
                           request: Request, page: str, user_id, email: str,
                           hashed_password: str | None) -> None:
    """Make the reset link, mail it and record it: after forgot-password has
    replied, so the reply takes the same time for every address. The request's
    session is closed by now, so the audit row gets one of its own."""
    sent = False
    try:
        token = await resets.issue(user_id=user_id, hashed_password=hashed_password)
        # In the fragment, so the token never reaches a server log on the way in.
        link = f"{page}#{urlencode({'token': token, 'email': email})}"
        sent = bool(await send_password_reset_link_email(
            settings, to=email, link=link, minutes=RESET_TTL_SECONDS // 60,
        ))
    except Exception as exc:  # noqa: BLE001 — nobody is waiting for an error now
        _log.warning("password_reset_mail_failed", error=repr(exc))
    await record_auth_event_isolated(
        get_session_factory(), action="auth.password_reset_requested", email=email,
        user_id=str(user_id), request=request, detail={"emailed": sent},
    )


@router.post("/reset-password", response_model=MessageOut, dependencies=[Depends(_reset_limit)])
async def reset_password(
    body: ResetPasswordRequest,
    request: Request,
    svc: AuthService = Depends(get_auth_service),
    redis=Depends(get_redis),
    session=Depends(get_session),
) -> MessageOut:
    """Set a new password from a forgot-password link, and sign out everywhere."""
    claim = await PasswordResetService(redis).consume(body.token)
    if claim is None:
        raise UnauthorizedError(_RESET_INVALID)
    user = await svc.users.get_by_id(claim.user_id)
    # The password changed since the link was sent (by any route): it is stale.
    if (
        user is None or not user.is_active or user.is_superadmin
        or password_fingerprint(user.id, user.hashed_password) != claim.fingerprint
    ):
        raise UnauthorizedError(_RESET_INVALID)
    await svc.reset_password(user=user, new=body.new_password)
    await record_auth_event(
        session, action="auth.password_reset", email=user.email,
        user_id=str(user.id), request=request,
    )
    return MessageOut(message="Your password has been changed. Sign in with the new one.")
