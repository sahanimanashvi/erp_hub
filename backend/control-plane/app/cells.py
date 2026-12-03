"""Talking to school servers ("cells") over their /api/cell API.

Every call carries the cell's own secret and names the super admin who acted,
so the school server's audit trail still says who changed what. A server that
does not answer is reported as unreachable — never treated as empty.
"""

from __future__ import annotations

import asyncio
import ipaddress
from datetime import UTC, datetime
from types import SimpleNamespace
from urllib.parse import urlsplit

import httpx
from skolar_common.logging import get_logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import crypto
from app.models import Deployment
from app.settings import get_settings

log = get_logger("cp.cells")


class CellError(RuntimeError):
    """A school server refused or could not be reached."""

    def __init__(self, message: str, *, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


# RFC 1918 and IPv6 unique-local: private networks proper. Not Python's wider
# is_private, which also counts documentation and other reserved ranges.
_PRIVATE_NETS = tuple(ipaddress.ip_network(n) for n in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7",
))


def private_host(host: str) -> bool:
    """A host reached only on this machine or a private network, where plain http is normal:
    localhost, a loopback or private-range IP, or a single-label name (a Docker or
    Kubernetes service)."""
    host = host.lower()
    if host == "localhost" or "." not in host and ":" not in host:
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_loopback or any(ip in net for net in _PRIVATE_NETS if ip.version == net.version)


def portal_urls(d: Deployment) -> dict[str, str]:
    """Where people reach this server's portals.

    https, except on a local or private-network domain: a development setup on
    localhost:3000 serves plain http, and https links there led nowhere.
    """
    if d.portal_urls:
        return dict(d.portal_urls)
    domain = d.portal_domain or get_settings().portal_domain
    scheme = "http" if private_host(urlsplit(f"//{domain}").hostname or "") else "https"
    # Every portal is a path of the one frontend on the server's domain.
    return {
        "student": f"{scheme}://{domain}/student",
        "teacher": f"{scheme}://{domain}/staff",
        "parent": f"{scheme}://{domain}/parent",
        "principal": f"{scheme}://{domain}/app",
    }


async def call(
    d: Deployment,
    method: str,
    path: str,
    *,
    json=None,
    params=None,
    actor: dict | None = None,
    timeout: float | None = None,
):
    secret = crypto.decrypt(d.secret_enc)
    if not secret:
        raise CellError(f"The key for server '{d.code}' cannot be read — rotate it.")
    headers = {"X-Cell-Key": secret}
    if actor:
        headers["X-Actor-Id"] = actor.get("id") or ""
        headers["X-Actor-Email"] = actor.get("email") or ""
    url = d.api_url.rstrip("/") + "/api/cell" + path
    try:
        async with httpx.AsyncClient(timeout=timeout or get_settings().cell_timeout_seconds) as c:
            res = await c.request(method, url, json=json, params=params, headers=headers)
    except httpx.HTTPError as exc:
        raise CellError(f"Server '{d.code}' is unreachable ({type(exc).__name__}).") from exc
    if res.status_code >= 400:
        detail = res.text[:300]
        try:
            body = res.json()
            detail = (body.get("error") or {}).get("message") or body.get("detail") or detail
        except ValueError:
            pass
        raise CellError(
            f"Server '{d.code}' answered {res.status_code}: {detail}", status=res.status_code
        )
    return res.json() if res.content else None


async def check(db: AsyncSession, d: Deployment) -> dict:
    """Ping one server and record what it said."""
    try:
        health = await call(d, "GET", "/health", timeout=8)
        d.health = {"ok": True, **(health or {})}
        d.last_seen_at = datetime.now(UTC)
    except CellError as exc:
        d.health = {"ok": False, "error": str(exc)}
    await db.flush()
    return d.health


async def probe(d: Deployment | None, api_url: str) -> dict:
    """Check an address before it is saved: is a Skolar ERP backend there?

    Reads the backend's public /health, which needs no key, so a new server can
    be checked before it has been given one. For an existing server it then
    asks the cell API at that address with the server's own key, because
    saving an address that holds a different key would cut the server off.

    ``key`` says what that second step found: "ok", "missing" (the server has
    no key set yet, expected while it is being set up), "wrong", or None when
    there was no key to try. ``ok`` is false only when saving would break it.
    """
    base = api_url.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            res = await c.get(base + "/health")
    except httpx.HTTPError as exc:
        return {"ok": False, "error": f"Nothing answered at {base} ({type(exc).__name__})."}
    try:
        body = res.json()
    except ValueError:
        body = None
    if res.status_code != 200 or not isinstance(body, dict) or body.get("service") != "backend":
        return {
            "ok": False,
            "error": f"{base} answered ({res.status_code}), but not as a Skolar ERP backend. "
            "Check the address and port.",
        }
    if "tenancy-service" not in (body.get("loaded") or []):
        return {
            "ok": False,
            "error": "The ERP backend is running, but its tenancy service did not load, "
            "so it cannot hold schools.",
        }
    if d is None or not crypto.decrypt(d.secret_enc):
        return {"ok": True, "key": None}
    at = SimpleNamespace(code=d.code, api_url=base, secret_enc=d.secret_enc)
    try:
        health = await call(at, "GET", "/health", timeout=8)  # type: ignore[arg-type]
    except CellError as exc:
        if exc.status == 404:
            return {"ok": True, "key": "missing"}
        if exc.status == 401:
            return {
                "ok": False,
                "key": "wrong",
                "error": f"That server holds a different key from '{d.code}'. "
                "Is this the right server?",
            }
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "key": "ok", "schools": (health or {}).get("schools")}


async def lookup_everywhere(
    deployments: list[Deployment], email: str
) -> list[tuple[Deployment, list]]:
    """Ask every server which of its schools an email belongs to, in parallel."""

    async def one(d: Deployment):
        try:
            res = await call(d, "GET", "/lookup", params={"email": email}, timeout=6)
            return d, res.get("memberships", []) if res else []
        except CellError as exc:
            log.warning("cell_lookup_failed", extra={"cell": d.code, "error": str(exc)[:200]})
            return d, []

    results = await asyncio.gather(*(one(d) for d in deployments))
    return [(d, m) for d, m in results if m]


async def ensure_primary(db: AsyncSession) -> Deployment | None:
    """Register this server as the cell "primary", if CELL_SECRET is set.

    Idempotent, and keeps the stored secret and this server's own address in
    step with the environment, so rotating CELL_SECRET or moving the backend to
    another port is all it takes. A stale address would make every plan change
    fail to reach this server's schools.
    """
    s = get_settings()
    if not s.cell_secret:
        return None
    d = (
        await db.execute(select(Deployment).where(Deployment.code == s.self_deployment_code))
    ).scalar_one_or_none()
    h = crypto.digest(s.cell_secret)
    if d is None:
        d = Deployment(
            code=s.self_deployment_code,
            name="Primary server",
            kind="shared",
            api_url=s.self_api_url,
            portal_domain=s.portal_domain,
            secret_hash=h,
            secret_enc=crypto.encrypt(s.cell_secret),
        )
        db.add(d)
        await db.flush()
    else:
        if d.secret_hash != h:
            d.secret_hash, d.secret_enc = h, crypto.encrypt(s.cell_secret)
        if s.self_api_url and d.api_url != s.self_api_url:
            d.api_url = s.self_api_url
        await db.flush()
    return d


__all__ = [
    "CellError",
    "call",
    "check",
    "ensure_primary",
    "lookup_everywhere",
    "portal_urls",
    "probe",
]
