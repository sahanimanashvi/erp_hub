"""Live cross-tenant isolation suite: School B tries to reach School A.

Runs against a LOCAL stack only (``infra/local.sh up/migrate/seed/backend``)
and is skipped unless pointed at one:

    SKOLAR_LIVE_BASE=http://127.0.0.1:8010 \\
    SKOLAR_LIVE_DB_URL=postgresql://<superuser>:<password>@127.0.0.1:5535/skolar \\
    python -m pytest tests/security -v

School A is the seeded demo school (slug ``green-valley``). The suite creates
School B with its own principal, plus one login that is principal at both
(the case where per-user policies used to leak), runs every probe, and removes
everything it made. It never writes to School A except one report export and
its audit lines, which it deletes again.

Each test is one attack, and passes when the attack fails.
"""
from __future__ import annotations

import asyncio
import os
import secrets
import uuid
from urllib.parse import urlparse

import pytest

httpx = pytest.importorskip("httpx")
asyncpg = pytest.importorskip("asyncpg")

BASE = os.getenv("SKOLAR_LIVE_BASE", "")
DB_URL = os.getenv("SKOLAR_LIVE_DB_URL", "")
SA_EMAIL = os.getenv("SKOLAR_LIVE_SUPERADMIN_EMAIL", "superadmin@skolarbot.com")
SA_PASSWORD = os.getenv("SKOLAR_LIVE_SUPERADMIN_PASSWORD", "skolar123")
SCHOOL_A_SLUG = os.getenv("SKOLAR_LIVE_SCHOOL_A", "green-valley")
APP_ROLE = os.getenv("SKOLAR_LIVE_APP_ROLE", "skolar_app")

_LOCAL = {"127.0.0.1", "localhost", "::1"}
if not BASE or not DB_URL:
    pytest.skip("set SKOLAR_LIVE_BASE and SKOLAR_LIVE_DB_URL to run the live suite",
                allow_module_level=True)
if urlparse(BASE).hostname not in _LOCAL or urlparse(DB_URL).hostname not in _LOCAL:
    pytest.skip("the live suite only runs against a local stack", allow_module_level=True)

DENIED = (401, 403, 404)


def _db(sql: str, *args, many: bool = False):
    async def go():
        conn = await asyncpg.connect(DB_URL.replace("postgresql+asyncpg://", "postgresql://"))
        try:
            return await (conn.fetch(sql, *args) if many else conn.fetchval(sql, *args))
        finally:
            await conn.close()
    return asyncio.run(go())


def _as_app_role(school_id: str | None, sql: str, *, bypass_setting: bool = False):
    """Run ``sql`` the way the app does: as the app role, inside one school."""
    async def go():
        conn = await asyncpg.connect(DB_URL.replace("postgresql+asyncpg://", "postgresql://"))
        try:
            async with conn.transaction():
                await conn.execute(f"SET LOCAL ROLE {APP_ROLE}")
                await conn.execute("SELECT set_config('app.current_school_id', $1, true)",
                                   school_id or "")
                if bypass_setting:
                    await conn.execute("SELECT set_config('app.bypass_rls', 'on', true)")
                return await conn.fetchval(sql)
        finally:
            await conn.close()
    return asyncio.run(go())


class World:
    pass


@pytest.fixture(scope="module")
def world():
    w = World()
    w.c = httpx.Client(base_url=BASE, timeout=60)
    r = w.c.post("/api/auth/login", json={"email": SA_EMAIL, "password": SA_PASSWORD})
    assert r.status_code == 200, "super admin sign-in failed; is the stack seeded?"
    w.sa = {"Authorization": f"Bearer {r.json()['access_token']}"}

    w.a = str(_db("SELECT id FROM schools WHERE slug = $1", SCHOOL_A_SLUG))
    assert w.a != "None", f"school {SCHOOL_A_SLUG!r} not found"
    w.a_student = str(_db("SELECT id FROM students WHERE school_id = $1 LIMIT 1", uuid.UUID(w.a)))
    w.a_staff = str(_db("SELECT id FROM staff WHERE school_id = $1 LIMIT 1", uuid.UUID(w.a)))
    w.a_invoice = str(_db("SELECT id FROM invoices WHERE school_id = $1 LIMIT 1", uuid.UUID(w.a)))
    w.a_principal_email = _db(
        "SELECT u.email FROM users u JOIN memberships m ON m.user_id = u.id "
        "WHERE m.school_id = $1 AND m.role = 'principal' ORDER BY u.created_at LIMIT 1",
        uuid.UUID(w.a))

    tag = secrets.token_hex(3)
    r = w.c.post("/api/tenancy/schools", headers=w.sa,
                 json={"name": f"Isolation Probe {tag}", "slug": f"isolation-probe-{tag}"})
    assert r.status_code in (200, 201), r.text
    w.b = r.json()["id"]
    w.emails = [f"b-principal-{tag}@example.com", f"two-schools-{tag}@example.com"]
    w.pw = "Probe-" + secrets.token_hex(8)
    for email in w.emails:
        r = w.c.post(f"/api/tenancy/schools/{w.b}/admins", headers=w.sa,
                     json={"email": email, "password": w.pw, "full_name": "Isolation Probe"})
        assert r.status_code == 201, r.text
    r = w.c.post(f"/api/tenancy/schools/{w.a}/admins", headers=w.sa,
                 json={"email": w.emails[1], "full_name": "Isolation Probe"})
    assert r.status_code == 201, r.text

    w.b_principal = _enter(w, w.emails[0], w.b)
    try:
        yield w
    finally:
        _cleanup(w)
        w.c.close()


def _enter(w, email: str, school: str) -> dict:
    r = w.c.post("/api/auth/login", json={"email": email, "password": w.pw})
    tok = r.json()["access_token"]
    r = w.c.post("/api/tenancy/context/switch", headers={"Authorization": f"Bearer {tok}"},
                 json={"school_id": school, "role": "principal"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _cleanup(w) -> None:
    users = [r["id"] for r in _db("SELECT id FROM users WHERE email = ANY($1::text[])", w.emails,
                                  many=True)]
    for sql in (
        "DELETE FROM report_jobs WHERE requested_by = ANY($1::uuid[])",
        "DELETE FROM report_audit_logs WHERE actor_user_id = ANY($1::uuid[])",
        "DELETE FROM report_templates WHERE owner_user_id = ANY($1::uuid[])",
        "DELETE FROM scheduled_reports WHERE created_by = ANY($1::uuid[])",
        "DELETE FROM refresh_tokens WHERE user_id = ANY($1::uuid[])",
        "DELETE FROM activity_logs WHERE actor_user_id = ANY($1::uuid[])",
        "DELETE FROM memberships WHERE user_id = ANY($1::uuid[])",
        "DELETE FROM users WHERE id = ANY($1::uuid[])",
    ):
        _db(sql, users)
    _db("DELETE FROM memberships WHERE school_id = $1", uuid.UUID(w.b))
    _db("DELETE FROM activity_logs WHERE target_id = $1 OR detail->>'school_id' = $1 "
        "OR detail->>'email' = ANY($2::text[])", w.b, w.emails)
    _db("DELETE FROM schools WHERE id = $1", uuid.UUID(w.b))


# ---- records by id ----------------------------------------------------------

def test_b_cannot_read_a_student_by_id(world) -> None:
    r = world.c.get(f"/api/erp/students/{world.a_student}", headers=world.b_principal)
    assert r.status_code in DENIED


def test_b_cannot_read_a_students_family(world) -> None:
    r = world.c.get(f"/api/erp/students/{world.a_student}/guardians", headers=world.b_principal)
    assert r.status_code in DENIED or r.json() == []


def test_b_cannot_read_a_staff_member(world) -> None:
    r = world.c.get(f"/api/erp/staff/{world.a_staff}", headers=world.b_principal)
    assert r.status_code in DENIED


def test_b_cannot_read_an_invoice(world) -> None:
    if world.a_invoice == "None":
        pytest.skip("School A has no invoices")
    r = world.c.get(f"/api/payments/invoices/{world.a_invoice}", headers=world.b_principal)
    assert r.status_code in DENIED


# ---- lists ------------------------------------------------------------------

def test_b_lists_hold_nothing_of_a(world) -> None:
    for path in ("/api/erp/students", "/api/erp/staff", "/api/erp/guardians",
                 "/api/payments/invoices", "/api/comm/announcements"):
        r = world.c.get(path, headers=world.b_principal, params={"limit": 100})
        assert r.status_code == 200, (path, r.status_code)
        items = r.json().get("items", [])
        assert all(str(i.get("school_id", world.b)) == world.b for i in items), path
        ids = {str(i.get("id")) for i in items}
        assert world.a_student not in ids and world.a_staff not in ids, path


# ---- identity and access ----------------------------------------------------

def test_b_cannot_switch_into_a(world) -> None:
    tok = world.c.post("/api/auth/login", json={"email": world.emails[0], "password": world.pw})
    r = world.c.post("/api/tenancy/context/switch",
                     headers={"Authorization": f"Bearer {tok.json()['access_token']}"},
                     json={"school_id": world.a, "role": "principal"})
    assert r.status_code in DENIED


def test_b_cannot_reset_a_principals_password(world) -> None:
    r = world.c.post("/api/tenancy/schools/me/members/password", headers=world.b_principal,
                     json={"email": world.a_principal_email, "password": "Taken-Over-123"})
    assert r.status_code in DENIED


def test_b_cannot_reset_the_super_admins_password(world) -> None:
    r = world.c.post("/api/tenancy/schools/me/members/password", headers=world.b_principal,
                     json={"email": SA_EMAIL, "password": "Taken-Over-123"})
    assert r.status_code in DENIED


def test_b_cannot_add_a_by_raw_user_id(world) -> None:
    uid = str(_db("SELECT id FROM users WHERE email = $1", world.a_principal_email))
    r = world.c.post("/api/tenancy/schools/me/members", headers=world.b_principal,
                     json={"user_id": uid, "role": "teacher"})
    assert r.status_code in (*DENIED, 422)


# ---- a login at both schools ------------------------------------------------

def test_a_report_made_at_a_is_not_readable_from_b(world) -> None:
    at_a = _enter(world, world.emails[1], world.a)
    r = world.c.post("/api/reports/export", headers=at_a,
                     json={"reportKey": "attendance.daily", "format": "csv"})
    assert r.status_code == 201, r.text
    job = r.json()["id"]
    at_b = _enter(world, world.emails[1], world.b)
    assert world.c.get(f"/api/reports/jobs/{job}", headers=at_b).status_code == 404
    log = world.c.get("/api/reports/audit", headers=at_b, params={"limit": 200}).json()
    assert all(e.get("school_id") in (None, world.b) for e in log)
    assert world.c.get(f"/api/reports/jobs/{job}", headers=at_a).status_code == 200


# ---- the database itself ----------------------------------------------------

def test_the_app_role_in_b_sees_none_of_as_rows(world) -> None:
    n = _as_app_role(world.b, f"SELECT count(*) FROM students WHERE school_id = '{world.a}'")
    assert n == 0


def test_the_app_role_with_no_school_sees_nothing(world) -> None:
    assert _as_app_role(None, "SELECT count(*) FROM students") == 0


def test_the_retired_bypass_setting_opens_nothing(world) -> None:
    n = _as_app_role(world.b, "SELECT count(*) FROM students", bypass_setting=True)
    assert n == 0


def test_no_tenant_table_is_left_without_forced_rls(world) -> None:
    rows = _db(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
        "JOIN information_schema.columns col ON col.table_name = c.relname "
        "AND col.table_schema = 'public' AND col.column_name = 'school_id' "
        "WHERE n.nspname = 'public' AND c.relkind = 'r' "
        "AND NOT (c.relrowsecurity AND c.relforcerowsecurity)", many=True)
    unprotected = sorted(r["relname"] for r in rows)
    assert [t for t in unprotected if t not in RLS_EXEMPT] == []


# Tables that hold a school_id without being one school's data, each reviewed.
RLS_EXEMPT = {
    # control-plane: the platform's register of schools, their subscription
    # payments and AI usage. Read and written only by control-plane, whose
    # every route is the super admin's.
    "cp_schools", "cp_school_payments", "cp_ai_usage",
    # Push registry keyed by login, not school: a handset belongs to a person
    # at every school they are in, and senders must read recipients' tokens.
    # Recipients are held to the sending school's members in notify_users;
    # a token is removed only by its owner (push.unregister).
    "device_tokens",
}
