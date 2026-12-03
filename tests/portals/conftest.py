"""Shared setup for the ERP portal tests.

These are LIVE tests: they need the backend and the portals actually running,
which is why nothing here is mocked. They are the counterpart to the per-service
unit suites under backend/*/tests — those prove a service's logic in isolation,
these prove the four portals a person signs in to still work against it.

    ERP_SMS/.venv-local/bin/python -m pytest tests/portals -v

Point them somewhere else with environment variables:

    SKOLAR_API=http://103.127.28.228:8000 \
    SKOLAR_PRINCIPAL_URL=https://app.skolarbot.com \
    ... python -m pytest tests/portals

Anything not running is SKIPPED, not failed. A red suite should mean the
product is broken, not that someone forgot to start pm2.

One login per role for the whole run. The backend rate-limits sign-in to five
attempts per window and answers 429 after that, so a fixture that logged in per
test would fail on the limit and look exactly like a broken password.
"""

from __future__ import annotations

import os
import pathlib
from dataclasses import dataclass, field

import httpx
import pytest

BACKEND = os.environ.get("SKOLAR_API", "http://localhost:8000")
PASSWORD = os.environ.get("SKOLAR_DEMO_PASSWORD", "skolar123")
TIMEOUT = float(os.environ.get("SKOLAR_TEST_TIMEOUT", "30"))


@dataclass(frozen=True)
class Portal:
    """One portal: who signs in to it, and where its pages are served."""

    role: str
    label: str
    email: str
    env_var: str
    default_url: str
    #: Every route under app/(app), i.e. every page this portal claims to have.
    routes: tuple[str, ...] = field(default_factory=tuple)

    @property
    def url(self) -> str:
        return os.environ.get(self.env_var, self.default_url).rstrip("/")


# Every portal is a route group of the one web app: frontend/website/app/(<group>)/<path>.
APP = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"


def _routes_of(group: str, path: str) -> tuple[str, ...]:
    """Every page this portal really has, read off disk.

    Discovered rather than listed. A hand-written list is wrong the moment
    someone adds a page, and — as the first run of this suite proved — wrong
    immediately: six of the principal's "routes" were section folders holding
    only sub-pages, with no page.tsx of their own, so /fees correctly 404s and
    the nav points at /fees/class-fee-structure. Reading the filesystem gets
    both the nesting and the absences right for free.

    Dynamic segments are skipped: /students/[id] needs a real id, and inventing
    one tests the 404 path rather than the page.
    """
    root = APP / f"({group})" / path / "(app)"
    if not root.is_dir():
        return ()
    out = []
    for page in sorted(root.rglob("page.tsx")):
        route = page.parent.relative_to(root).as_posix()
        if route == ".":
            continue
        if "[" in route or "(" in route:
            continue
        out.append(route)
    return tuple(out)


PORTALS: tuple[Portal, ...] = (
    Portal("principal", "Principal", "principal@greenvalley.edu",
           "SKOLAR_PRINCIPAL_URL", "http://localhost:3000/app", _routes_of("principal", "app")),
    Portal("teacher", "Staff", "teacher@demo.skolarbot.com",
           "SKOLAR_TEACHER_URL", "http://localhost:3000/staff", _routes_of("staff", "staff")),
    Portal("student", "Student", "student@demo.skolarbot.com",
           "SKOLAR_STUDENT_URL", "http://localhost:3000/student", _routes_of("student", "student")),
    Portal("parent", "Parent", "parent@demo.skolarbot.com",
           "SKOLAR_PARENT_URL", "http://localhost:3000/parent", _routes_of("parent", "parent")),
)

BY_ROLE = {p.role: p for p in PORTALS}


def _reachable(url: str) -> bool:
    try:
        httpx.get(url, timeout=5, follow_redirects=True)
        return True
    except Exception:
        return False


@pytest.fixture(scope="session")
def backend() -> str:
    """The API base, or skip everything that needs it."""
    if not _reachable(f"{BACKEND}/health"):
        pytest.skip(f"no backend at {BACKEND} — start it, or set SKOLAR_API")
    return BACKEND


@pytest.fixture(scope="session")
def tokens(backend: str) -> dict[str, dict]:
    """A scoped session per role, minted once.

    Walks the same three steps the portals and the mobile app walk:
    login -> memberships/me -> context/switch. An account token cannot call the
    ERP; only the scoped one can, which is exactly the step worth covering here.
    """
    out: dict[str, dict] = {}
    with httpx.Client(base_url=backend, timeout=TIMEOUT) as c:
        for portal in PORTALS:
            r = c.post("/api/auth/login", json={"email": portal.email, "password": PASSWORD})
            if r.status_code == 429:
                pytest.skip("sign-in rate limit hit — wait for the window and re-run")
            assert r.status_code == 200, f"{portal.role} login: {r.status_code} {r.text[:160]}"
            account = r.json()["access_token"]

            r = c.get("/api/tenancy/memberships/me", headers={"Authorization": f"Bearer {account}"})
            assert r.status_code == 200, f"{portal.role} memberships: {r.status_code}"
            mine = [m for m in r.json() if m["role"] == portal.role and m["status"] == "active"]
            assert mine, f"{portal.email} has no active {portal.role} membership"

            r = c.post("/api/tenancy/context/switch",
                       json={"school_id": mine[0]["school_id"], "role": portal.role},
                       headers={"Authorization": f"Bearer {account}"})
            assert r.status_code == 200, f"{portal.role} context/switch: {r.status_code} {r.text[:160]}"
            out[portal.role] = {
                "token": r.json()["access_token"],
                "school": mine[0],
                "refresh": bool(r.json().get("refresh_token") or account),
            }
    return out


@pytest.fixture(scope="session")
def api(backend: str, tokens: dict[str, dict]):
    """GET a path as a role, returning (status, body)."""

    def _get(role: str, path: str):
        headers = {"Authorization": f"Bearer {tokens[role]['token']}"}
        try:
            r = httpx.get(f"{backend}{path}", headers=headers, timeout=TIMEOUT)
        except Exception as exc:  # a connection failure is a result, not a crash
            return 0, str(exc)
        try:
            return r.status_code, r.json()
        except Exception:
            return r.status_code, r.text[:200]

    return _get
