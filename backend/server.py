"""Single-port backend: one process that serves every service's routes.

Historically each microservice ran its own uvicorn (ports 8001-8009) behind a
gateway on 8000. This module loads every service *in-process* and re-exposes
their ``/api/*`` and ``/internal/*`` routes on a single port (8000), so the whole
backend is one process on one port. The frontend already talks only to the
gateway port, so nothing changes for it; the old gateway proxy is no longer
needed because the routes are now local.

Why the isolated import dance below: every service is a Python package literally
named ``app`` rooted in its own directory, so they cannot be imported the normal
way — the second ``import app.main`` would collide with the first in
``sys.modules``. We therefore import each service in isolation: purge any
``app*`` modules from the cache, put that service's directory on ``sys.path``,
import ``app.main`` (its module body creates the engine/redis and wires the
dependency layer), capture the objects we need, then purge again before the next
service. The captured route handlers keep working because they hold direct
references to their already-configured dependencies; nothing re-imports ``app.*``
at request time.

Run it from the ``backend/`` directory:

    python -m uvicorn server:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import asyncio
import importlib
import os
import sys
import time
from collections import OrderedDict
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent

# skolar_common lives here. The editable install of it points at a stale path on
# dev machines, so add the real location explicitly rather than trusting the
# environment's PYTHONPATH.
_COMMON = REPO_ROOT / "libs" / "py-common"
if _COMMON.is_dir() and str(_COMMON) not in sys.path:
    sys.path.insert(0, str(_COMMON))

# Put backend/.env into the real process environment, not just into each
# service's pydantic Settings.
#
# Every service reads its own .env through BaseSettings, which populates Settings
# OBJECTS — it never touches os.environ. Anything that reads os.getenv therefore
# saw nothing at all under pm2, which launches uvicorn with a bare environment:
# graph_mail.enabled() was False and comm-service's SMTP fallback was
# "not configured", so every demo lead 502'd with `lead_email_not_configured`
# while the same code worked in a shell that had sourced .env. Load it here,
# before any service is imported, so os.getenv and Settings agree.
#
# override=False: a real environment variable (pm2 env, systemd, a shell export)
# still wins over the file, which is what a deployment expects.
#
# Then the repository's own .env (ERP_POC/.env), which holds the mail settings
# (GRAPH_*) that send new logins their credentials. Read second, so it only
# fills in what the environment and backend/.env leave unset.
try:
    from dotenv import load_dotenv

    load_dotenv(BACKEND_DIR / ".env", override=False)
    load_dotenv(REPO_ROOT / ".env", override=False)
except ImportError:  # python-dotenv absent — Settings still work, os.getenv won't
    pass

# Services to fold in, in load order. Order is cosmetic — routes are uniquely
# prefixed per service — but auth goes first so its identity models register
# before anything that references them. The gateway is intentionally excluded:
# its only job was to proxy to these services, which now live here.
SERVICES: list[str] = [
    "auth-service",
    "tenancy-service",
    "erp-service",
    "lms-service",
    "ai-service",
    "tutor-service",
    "comm-service",
    "payment-service",
    "analytics-service",
    "content-service",  # the LMS content bank, on its own database (CONTENT_DATABASE_URL)
    "tablet-service",   # Skolar Bot tablets: QR enrolment, health, app list
]

# The control plane (school-server registry, plans and subscriptions, AI model
# management, the AI gateway, AI usage, login routing) runs on the CENTRAL
# server — which today is the only server. A school-only server in a
# multi-server deployment sets CP_ENABLED=false and exposes none of it.
if os.getenv("CP_ENABLED", "true").strip().lower() not in ("0", "false", "no", "off"):
    SERVICES.append("control-plane")

# Infrastructure routes every service owns individually; the aggregator provides
# a single version of each, so the per-service copies are dropped when merging.
# Everything else — the lazily-included API routers (FastAPI wraps each
# ``include_router`` call in an ``_IncludedRouter`` route resolved at request
# time) and any directly-registered ``/api`` / ``/internal`` routes — is kept.
# Services whose request handlers do *function-local* ``from app.… import …``
# (e.g. ai-service's ``/api/ai/boundaries`` imports ``app.boundaries`` at call
# time). Their module tree must stay resident in ``sys.modules`` after loading,
# or those imports raise ``ModuleNotFoundError: No module named 'app'`` on the
# first request. Because every service's package is literally named ``app``,
# only ONE such tree can be resident at a time — so at most one service may be
# listed here. If a second service ever needs it, hoist its ``from app.…``
# imports to module top-level (which runs at load time) instead of listing it.
_KEEP_RESIDENT = ("ai-service",)

_SKIP_PATHS = {
    "/openapi.json",
    "/docs",
    "/docs/oauth2-redirect",
    "/redoc",
    "/",
    "/health",
    "/ready",
}


def _is_infra_wrapper(route) -> bool:
    """True for an ``_IncludedRouter`` that only carries per-service health/root
    routes (e.g. the shared ``build_health_router``), so we can drop it and keep
    a single aggregated ``/health`` and ``/ready``."""
    orig = getattr(route, "original_router", None)
    if orig is None:
        return False
    sub_paths = [getattr(r, "path", None) for r in orig.routes]
    return bool(sub_paths) and all(p in _SKIP_PATHS for p in sub_paths)


def _purge_app_modules() -> None:
    """Drop every cached ``app`` / ``app.*`` module so the next service's package
    of the same name imports cleanly."""
    for name in [m for m in sys.modules if m == "app" or m.startswith("app.")]:
        del sys.modules[name]


def _load_service(name: str):
    """Import one service's ``app.main`` in isolation and return the module."""
    svc_dir = BACKEND_DIR / name
    _purge_app_modules()
    sys.path.insert(0, str(svc_dir))
    try:
        return importlib.import_module("app.main")
    finally:
        try:
            sys.path.remove(str(svc_dir))
        except ValueError:  # pragma: no cover - defensive
            pass


# Imported after _COMMON is on the path so skolar_common resolves.
import structlog  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from sqlalchemy import text as sa_text  # noqa: E402
from skolar_common.app_factory import create_app  # noqa: E402
from skolar_common.holiday_reminders import reminder_loop  # noqa: E402
from skolar_common.modules import label_of as module_label, module_for_path  # noqa: E402
from skolar_common.redis import create_redis  # noqa: E402
from skolar_common.security import decode_token  # noqa: E402
from skolar_common import sites  # noqa: E402


def _load_settings():
    """Load the gateway's settings (CORS, redis_url, etc.) in isolation — it is
    itself an ``app`` package, so it needs the same treatment as the services."""
    gw_dir = BACKEND_DIR / "gateway"
    _purge_app_modules()
    sys.path.insert(0, str(gw_dir))
    try:
        mod = importlib.import_module("app.settings")
        return mod.get_settings()
    finally:
        try:
            sys.path.remove(str(gw_dir))
        except ValueError:  # pragma: no cover
            pass
        _purge_app_modules()


log = structlog.get_logger("backend")
settings = _load_settings()

# Redis for the parent app's own state (rate limiters on merged routes read
# ``request.app.state.redis``, which is now the parent app).
redis_client = create_redis(settings.redis_url)

_engines: list = []
_redis_clients: list = [redis_client]
_loaded: list[str] = []
_failed: dict[str, str] = {}

# erp-service owns the holiday calendar; its session factory is captured during
# mounting so the reminder sweep can reuse it (see _startup).
_erp_session_factory = None
# erp-service's online-class sweep (reminders, closing forgotten rooms).
_class_reminders = None
_class_task: asyncio.Task | None = None
_reminder_task: asyncio.Task | None = None

# Scheduled reports. Analytics wires its runner into its own ``create_app``
# lifespan, which is exactly the trap this file sets: _mount_services copies each
# service's *routes* onto this app and nothing else, so a sub-app's startup hook
# never fires here. Wired in below so the runner actually starts under the
# single-port backend — the only way this is really deployed.
_analytics_session_factory = None
_analytics_settings = None
_analytics_runner = None

# tenancy-service owns platform_settings, where maintenance mode is declared.
# Captured for the same reason as the two above: only routes are merged onto
# this app, so anything that needs a service's session factory has to take it
# during mounting.
_tenancy_session_factory = None
_reports_scheduler_task: asyncio.Task | None = None
_reports_scheduler_stop: asyncio.Event | None = None
_reports_scheduler_client = None

# Days of notice before a holiday. Env-tunable so a school can widen or narrow
# the window without a code change; 0 or below switches reminders off entirely.
HOLIDAY_REMINDER_DAYS = int(os.getenv("HOLIDAY_REMINDER_DAYS", "3"))


async def _startup() -> None:
    """Start the daily holiday-reminder sweep.

    Safe to run in-process because the backend is a single uvicorn worker — with
    several workers each would sweep, and only the idempotency check in
    ``holiday_reminders`` would keep the bell from ringing twice.
    """
    global _reminder_task, _class_task
    if _class_reminders is not None and _erp_session_factory is not None:
        _class_task = asyncio.create_task(_class_reminders.loop(_erp_session_factory))
        log.info("online_class_sweep_started")
    if HOLIDAY_REMINDER_DAYS <= 0:
        log.info("holiday_reminders_disabled", days=HOLIDAY_REMINDER_DAYS)
        return
    if _erp_session_factory is None:
        log.warning("holiday_reminders_unavailable", reason="erp-service not loaded")
        return
    _reminder_task = asyncio.create_task(
        reminder_loop(_erp_session_factory, days_ahead=HOLIDAY_REMINDER_DAYS)
    )
    log.info("holiday_reminders_started", days_ahead=HOLIDAY_REMINDER_DAYS)
    await _start_reports_scheduler()


async def _start_reports_scheduler() -> None:
    """Run due scheduled reports — generate, mail, audit, advance next_run_at."""
    global _reports_scheduler_task, _reports_scheduler_stop, _reports_scheduler_client
    if (_analytics_session_factory is None or _analytics_settings is None
            or _analytics_runner is None):
        log.warning("reports_scheduler_unavailable", reason="analytics-service not loaded")
        return
    if not getattr(_analytics_settings, "reports_scheduler_enabled", False):
        log.info("reports_scheduler_disabled")
        return
    import httpx

    _reports_scheduler_stop = asyncio.Event()
    _reports_scheduler_client = httpx.AsyncClient(timeout=30.0)
    _reports_scheduler_task = asyncio.create_task(
        _analytics_runner.loop(_reports_scheduler_client, _analytics_settings,
                               _analytics_session_factory, _reports_scheduler_stop)
    )
    # runner.loop() logs "reports_scheduler_started" itself; no second line here.


async def _shutdown() -> None:
    if _reminder_task is not None:
        _reminder_task.cancel()
    if _class_task is not None:
        _class_task.cancel()
    if _reports_scheduler_stop is not None:
        _reports_scheduler_stop.set()
    if _reports_scheduler_task is not None:
        _reports_scheduler_task.cancel()
    if _reports_scheduler_client is not None:
        try:
            await _reports_scheduler_client.aclose()
        except Exception:  # noqa: BLE001
            pass
    for eng in _engines:
        try:
            await eng.dispose()
        except Exception:  # noqa: BLE001 - best-effort cleanup
            pass
    for rc in _redis_clients:
        try:
            await rc.aclose()
        except Exception:  # noqa: BLE001
            pass


app = create_app(settings=settings, version="1.0.0", on_startup=_startup,
                 on_shutdown=_shutdown, redis=redis_client)


def _snapshot_app_modules() -> dict:
    """Capture the current ``app`` / ``app.*`` modules — valid right after a load,
    when they belong to exactly one service."""
    return {k: v for k, v in sys.modules.items()
            if k == "app" or k.startswith("app.")}


def _mount_services() -> None:
    resident: dict = {}
    for name in SERVICES:
        try:
            mod = _load_service(name)
        except Exception as exc:  # noqa: BLE001 - one bad service must not sink the rest
            _failed[name] = repr(exc)
            log.error("service_load_failed", service=name, error=repr(exc))
            continue

        if name in _KEEP_RESIDENT:
            # Save this service's module tree so its function-local ``from app.…``
            # imports still resolve at request time (see _KEEP_RESIDENT).
            resident.update(_snapshot_app_modules())

        sub = mod.app
        merged = 0
        for route in sub.router.routes:
            # ``_IncludedRouter`` wrappers have ``path is None`` and carry the
            # real routers; keep those. Drop only the per-service infra routes.
            if getattr(route, "path", None) in _SKIP_PATHS:
                continue
            if _is_infra_wrapper(route):
                continue
            app.router.routes.append(route)
            merged += 1

        # Keep the service's engine/redis alive for the process lifetime and
        # dispose them on shutdown. (Every service module exposes these names.)
        eng = getattr(mod, "engine", None)
        if eng is not None:
            _engines.append(eng)
        rc = getattr(mod, "redis_client", None)
        if rc is not None:
            _redis_clients.append(rc)
        if name == "erp-service":
            global _erp_session_factory, _class_reminders
            _erp_session_factory = getattr(mod, "session_factory", None)
            # Held for the same reason as analytics' runner below: app.* is
            # purged after mounting, so it cannot be imported later.
            _class_reminders = getattr(mod, "class_reminders", None)
        if name == "tenancy-service":
            global _tenancy_session_factory
            _tenancy_session_factory = getattr(mod, "session_factory", None)
        if name == "analytics-service":
            # Captured for the scheduled-reports runner, for the same reason as
            # erp's above: only this module's routes are merged into the app
            # below, never its lifespan, so anything a service starts on startup
            # has to be started from here instead.
            global _analytics_session_factory, _analytics_settings, _analytics_runner
            _analytics_session_factory = getattr(mod, "session_factory", None)
            _analytics_settings = getattr(mod, "settings", None)
            # Hold the module object itself: _purge_app_modules drops every
            # ``app.*`` entry after mounting, so importing it later would fail
            # or, worse, resolve to a different service's ``app`` package.
            _analytics_runner = getattr(mod, "runner", None)

        _loaded.append(name)
        log.info("service_loaded", service=name, routes=merged)

    # Tidy the cache after the last service, then re-install the one service
    # whose handlers import ``app.*`` lazily so those imports resolve at runtime.
    _purge_app_modules()
    sys.modules.update(resident)
    # Force OpenAPI to rebuild now that every route is attached.
    app.openapi_schema = None


_mount_services()


# --------------------------------------------------------------------------- #
# Maintenance mode
# --------------------------------------------------------------------------- #
# Declaring a maintenance window used to change nothing: the setting was stored
# in platform_settings and no portal or service ever read it, so the only real
# way to take the platform down was the process manager — outside the product.
# This guard makes the switch mean what it says.
#
# What stays reachable while maintenance is on, and why:
#   * the health probes, so monitoring can still see the process is alive;
#   * reading maintenance state, so a portal can render "we're down" instead of
#     a broken login form;
#   * sign-in and platform settings, so a super admin can get in and switch it
#     back off. Locking the operator out of the switch that ends the outage is
#     the one failure mode this must not have.
_MAINTENANCE_TTL = 15.0            # seconds; a switch takes effect within this
_MAINTENANCE_ALWAYS_OPEN = (
    "/health", "/ready", "/api/platform-health",
    "/api/tenancy/maintenance",
    "/api/auth/login", "/api/auth/login-by-id", "/api/auth/refresh",
    "/api/auth/logout", "/api/auth/me",
    "/api/tenancy/platform-settings",
    "/api/tenancy/memberships/me", "/api/tenancy/context/switch",
)
_maintenance_cache: dict = {"at": 0.0, "value": {}}


async def _maintenance_state() -> dict:
    """Read the declared window, cached briefly so this costs one query every
    _MAINTENANCE_TTL seconds rather than one per request."""
    now = time.monotonic()
    if now - _maintenance_cache["at"] < _MAINTENANCE_TTL:
        return _maintenance_cache["value"]
    value: dict = {}
    factory = _tenancy_session_factory
    if factory is not None:
        try:
            async with factory() as session:
                row = (await session.execute(
                    sa_text("SELECT value FROM platform_settings WHERE key = 'maintenance'")
                )).scalar_one_or_none()
            if isinstance(row, dict):
                value = row
        except Exception as exc:  # noqa: BLE001 — never fail a request over this
            log.warning("maintenance_state_unavailable", error=repr(exc))
    _maintenance_cache["at"] = now
    _maintenance_cache["value"] = value
    return value


def _verified_claims(request) -> dict | None:
    """The access token's claims, from wherever the routes read it: the
    Authorization header, else the httpOnly ``access_token`` cookie (see
    skolar_common.auth). Reading the header alone let a browser on cookie auth
    walk past both guards: no plan check, and no maintenance door for its super
    admin.

    VERIFIED — signature and expiry against the platform's JWT secret, and it
    must be an access token. These claims used to be read unverified, on the
    theory that every route behind the guards authenticates anyway; but the
    routes that do NOT (public forms, sign-up, forgot-password) were then open
    to anyone during maintenance who sent ``{"role": "superadmin"}`` unsigned.
    A token that fails verification counts as no token at all.
    """
    header = request.headers.get("authorization") or ""
    token = header[7:] if header.lower().startswith("bearer ") else request.cookies.get("access_token")
    if not token:
        return None
    try:
        claims = decode_token(token.strip(), secret=settings.jwt_secret_key,
                              algorithms=[settings.jwt_algorithm])
    except Exception:  # noqa: BLE001 — forged, expired or garbage: no token
        return None
    if not isinstance(claims, dict) or claims.get("type") != "access":
        return None
    return claims


def _is_superadmin_request(request) -> bool:
    """Is this call carrying a (verified) super-admin token?"""
    claims = _verified_claims(request) or {}
    return claims.get("role") == "superadmin" or bool(claims.get("is_superadmin"))


@app.middleware("http")
async def maintenance_guard(request, call_next):
    path = request.url.path
    if request.method == "OPTIONS" or path.startswith(_MAINTENANCE_ALWAYS_OPEN):
        return await call_next(request)
    state = await _maintenance_state()
    if not state.get("enabled"):
        return await call_next(request)
    if state.get("allow_superadmin", True) and _is_superadmin_request(request):
        return await call_next(request)
    banner = state.get("banner")
    message = banner if isinstance(banner, str) and banner.strip() else (
        "Skolar is down for scheduled maintenance. Please try again shortly."
    )
    return JSONResponse(
        status_code=503,
        content={"error": {"code": "maintenance", "message": message}},
        headers={"Retry-After": "300"},
    )


# ─── plan modules ────────────────────────────────────────────────────────────
# The control plane pushes each school's ERP modules into schools.modules
# (NULL = every module). A call to a module the school's plan leaves out is
# refused here, once, rather than in every route of every service. Which module
# a path belongs to is skolar_common.modules — the same catalog the super admin
# picks from. Portals hide the pages too; this is what makes it more than a UI.
_MODULES_TTL = 15.0                # seconds; a plan change takes effect within this
# Least-recently-used, and bounded: one entry per school id seen. Unbounded, a
# stream of made-up school ids (they were read from unverified tokens) grew it
# without limit. A few thousand covers every real school many times over.
_MODULES_CACHE_MAX = 4096
_modules_cache: OrderedDict[str, tuple[float, list | None]] = OrderedDict()


def _remember_modules(school_id: str, entry: tuple[float, list | None]) -> None:
    _modules_cache[school_id] = entry
    _modules_cache.move_to_end(school_id)
    while len(_modules_cache) > _MODULES_CACHE_MAX:
        _modules_cache.popitem(last=False)


async def _school_modules(school_id: str) -> list | None:
    now = time.monotonic()
    hit = _modules_cache.get(school_id)
    if hit and now - hit[0] < _MODULES_TTL:
        _modules_cache.move_to_end(school_id)
        return hit[1]
    value = None
    factory = _tenancy_session_factory
    if factory is not None:
        try:
            async with factory() as session:
                value = (await session.execute(
                    sa_text("SELECT modules FROM schools WHERE id = CAST(:id AS uuid)"),
                    {"id": school_id},
                )).scalar_one_or_none()
        except Exception as exc:  # noqa: BLE001 — never fail a request over this
            log.warning("school_modules_unavailable", error=repr(exc))
            return None
    entry = (now, value if isinstance(value, list) else None)
    _remember_modules(school_id, entry)
    return entry[1]


@app.middleware("http")
async def module_guard(request, call_next):
    path = request.url.path
    module = module_for_path(path) if path.startswith("/api/") else None
    if module is None or request.method == "OPTIONS":
        return await call_next(request)
    claims = _verified_claims(request)
    if claims is None:
        return await call_next(request)
    school_id = claims.get("sch")
    if not school_id or claims.get("role") == "superadmin" or claims.get("is_superadmin"):
        return await call_next(request)
    allowed = await _school_modules(str(school_id))
    if allowed is None or module in allowed:
        return await call_next(request)
    return JSONResponse(
        status_code=403,
        content={"error": {
            "code": "module_not_in_plan",
            "message": f"{module_label(module)} is not included in your school's plan.",
            "details": {"module": module},
        }},
    )


# ─── school addresses ────────────────────────────────────────────────────────
# With SCHOOL_SUBDOMAINS on, a session made on a school's own address is tied to
# that school (skolar_common.sites). Here every call is held to it: on a school's
# address only that school's sessions are accepted, on the administrators' only
# a platform administrator's. A 401, so a portal holding the wrong session simply
# signs in again where it is. Sign-in and token routes check the address
# themselves, and the platform's own address and direct calls are not restricted.
_SITE_OPEN = (
    "/api/auth/login", "/api/auth/refresh", "/api/auth/logout", "/api/auth/oauth/",
    "/api/auth/otp/", "/api/auth/forgot-password", "/api/auth/reset-password",
    "/api/auth/2fa/",
)


def _site_refusal(site: sites.Site, claims: dict) -> str | None:
    """Why a verified token may not be used on this address, or None."""
    superadmin = claims.get("role") == "superadmin" or bool(claims.get("is_superadmin"))
    if site.kind == "admin" and not superadmin:
        return "This address is for the platform's administrators."
    if site.kind == "school" and (superadmin or claims.get("site") != site.slug):
        return "This session was signed in at another address. Please sign in again here."
    return None


@app.middleware("http")
async def site_guard(request, call_next):
    path = request.url.path
    if (not sites.enabled() or request.method == "OPTIONS" or not path.startswith("/api/")
            or path.startswith(_SITE_OPEN)):
        return await call_next(request)
    site = sites.request_site(request)
    if site.kind not in ("school", "admin"):
        return await call_next(request)
    claims = _verified_claims(request)
    why = _site_refusal(site, claims) if claims is not None else None
    if why is None:
        return await call_next(request)
    return JSONResponse(status_code=401, content={"error": {"code": "wrong_site", "message": why}})


def _health_payload() -> dict:
    return {
        "status": "ok" if not _failed else "degraded",
        "service": "backend",
        "loaded": _loaded,
        "failed": _failed,
    }


@app.get("/health", tags=["health"])
async def health() -> dict:
    return _health_payload()


# The same probe under an /api prefix.
#
# The portals proxy /api/* to this backend, and in production the edge (nginx)
# forwards /api/* here directly rather than through Next's rewrite table — so a
# health rail asking for /api/platform-health got a 404 and every service read
# "Unknown" forever. Serving the alias here means the panel works whichever hop
# the request takes.
@app.get("/api/platform-health", tags=["health"])
async def platform_health() -> dict:
    return _health_payload()


@app.get("/ready", tags=["health"])
async def ready() -> JSONResponse:
    ok = not _failed
    return JSONResponse(
        status_code=200 if ok else 503,
        content={
            "status": "ready" if ok else "degraded",
            "loaded": _loaded,
            "failed": _failed,
        },
    )


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": "backend", "status": "running", "docs": app.docs_url,
            "services": _loaded}
