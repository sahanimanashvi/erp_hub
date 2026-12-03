"""Which address a request came through, when every school has its own.

With SCHOOL_SUBDOMAINS on, each school signs in at ``<slug>.<PORTAL_DOMAIN>``
(green-valley.skolarbot.com), the platform's administrators at
``admin.<PORTAL_DOMAIN>`` (or ADMIN_SUBDOMAIN, e.g. ``superadmin``), and
``PORTAL_DOMAIN`` itself is the platform's own site (marketing, the central
sign-in that sends people on to their school).

A session made on a school's address is tied to that school: its tokens carry
``bnd`` (the school's id) and ``site`` (the address label), it can only ever
enter that school, and it is refused on any other school's address. One school's
pages can therefore never hold, or use, a session for another school, even for
a person who belongs to both.

How the address is read. Browsers reach the backend through the website, whose
proxy sets X-Forwarded-Host to the Host the browser used (overwriting any the
browser sent). Without that header the request's own Host is used. Anything not
under PORTAL_DOMAIN - a server-to-server call, the API called by its own address
- is "other": no school, no admin, and nothing here restricts it.

Off (the default), every request is "other" and nothing changes.
"""

from __future__ import annotations

import ipaddress
import os
import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlsplit

from .exceptions import ForbiddenError
from .reserved import RESERVED_SUBDOMAINS

SiteKind = Literal["school", "admin", "platform", "other"]
_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")


class WrongSiteError(ForbiddenError):
    """This account, or this session, does not belong on this address."""

    code = "wrong_site"

#: The super admin's address label by default: admin.<PORTAL_DOMAIN>.
ADMIN_LABEL = "admin"


def admin_label() -> str:
    """The administrators' address label: ADMIN_SUBDOMAIN (superadmin), else admin.

    It must be a reserved name (reserved.py), so that no school can hold it.
    """
    label = os.getenv("ADMIN_SUBDOMAIN", "").strip().lower()
    return label if label and _LABEL.fullmatch(label) else ADMIN_LABEL


def enabled() -> bool:
    """Is per-school addressing switched on (SCHOOL_SUBDOMAINS=1)?"""
    return os.getenv("SCHOOL_SUBDOMAINS", "").strip().lower() in ("1", "true", "yes", "on")


def _authority(value: str) -> str:
    """``host[:port]``, lower-cased, without a default port or trailing dot."""
    parts = urlsplit(f"//{value.strip()}")
    host = (parts.hostname or "").rstrip(".")
    try:
        port = parts.port
    except ValueError:
        port = None
    return f"{host}:{port}" if port and port not in (80, 443) else host


def base_domain() -> str:
    """PORTAL_DOMAIN as an authority: ``skolarbot.com``, ``localhost:3000``."""
    return _authority(os.getenv("PORTAL_DOMAIN", "") or "skolarbot.com")


@dataclass(frozen=True, slots=True)
class Site:
    kind: SiteKind
    #: The school's address label (its slug) when ``kind == "school"``.
    slug: str | None = None


OTHER = Site("other")


def site_of_host(host: str | None, base: str | None = None) -> Site:
    """What a Host value addresses, under ``base`` (default PORTAL_DOMAIN)."""
    if not host:
        return OTHER
    here = _authority(host.split(",")[0])
    base = _authority(base) if base is not None else base_domain()
    if not here or not base:
        return OTHER
    if here == base:
        return Site("platform")
    if not here.endswith("." + base):
        return OTHER
    label = here[: -len(base) - 1]
    # A deeper name (a.b.skolarbot.com) is no school's address.
    if not label or "." in label:
        return OTHER
    if label == admin_label():
        return Site("admin")
    if label in RESERVED_SUBDOMAINS:
        return Site("platform")
    return Site("school", label)


def request_site(request) -> Site:
    """The site a request came through; always "other" while switched off."""
    if not enabled():
        return OTHER
    headers = request.headers
    return site_of_host(headers.get("x-forwarded-host") or headers.get("host"))


def tie_of(principal) -> dict | None:
    """The claims tying ``principal``'s session to one school's address, if any.

    Every token minted from a tied session must carry them on (the school
    switch, "Log in as"), or the session would shed the tie at its next step.
    """
    if not getattr(principal, "bound_school", None):
        return None
    return {"bnd": principal.bound_school, "site": principal.site}


def _scheme(authority: str) -> str:
    """http on a local or private-network name (no certificate there), else https."""
    host = urlsplit(f"//{authority}").hostname or ""
    try:
        ip = ipaddress.ip_address(host)
        return "http" if ip.is_private or ip.is_loopback else "https"
    except ValueError:
        local = host == "localhost" or host.endswith((".localhost", ".local"))
        return "http" if local else "https"


def origin(label: str | None = None) -> str:
    """``https://<label>.<PORTAL_DOMAIN>``, or the bare domain without a label."""
    base = base_domain()
    return f"{_scheme(base)}://{f'{label}.{base}' if label else base}"


def school_origin(slug: str) -> str:
    """A school's own address: ``https://green-valley.skolarbot.com``."""
    return origin(slug)


def admin_origin() -> str:
    """The platform administrators' address: ``https://admin.skolarbot.com``."""
    return origin(admin_label())


__all__ = [
    "ADMIN_LABEL", "OTHER", "Site", "SiteKind", "WrongSiteError", "admin_label", "admin_origin",
    "base_domain",
    "enabled", "origin", "request_site", "school_origin", "site_of_host", "tie_of",
]
