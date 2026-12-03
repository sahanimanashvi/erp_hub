"""Super admin reports read what the platform records, and say what it does not.

* Module Adoption was a constant table ("AI Tutor 41%") with a Schools column of
  ``n * pct / 100``. It now counts ``schools.modules`` (NULL = every module).
* Custom Reports ran the Platform Overview handler: the Total Schools report
  under another title, flagged live.
* Login Activity, Failed Login and Suspicious Activity said sign-ins were "not
  recorded anywhere" while the auth service writes every one to the log.
* User Activity and the audit reports read the newest 100 rows and applied the
  date range to those.
* The platform dashboard turned a service that did not answer into zeros.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app import aggregator  # noqa: E402
from app.aggregator import DownstreamUnavailable  # noqa: E402
from app.reports import engine  # noqa: E402
from app.reports.catalog import catalog_for, get_report  # noqa: E402
from app.schemas import PlatformOverview  # noqa: E402
from skolar_common.modules import MODULES  # noqa: E402


class _Settings:
    tenancy_service_url = erp_service_url = lms_service_url = "http://x"
    payment_service_url = comm_service_url = ai_service_url = "http://x"


def _school(i: int, modules) -> dict:
    return {"id": f"s{i}", "name": f"School {i}", "slug": f"school-{i}", "plan": "basic",
            "status": "active", "modules": modules}


def _event(i: int, action: str, email: str, day: str, ip: str | None = "10.0.0.1") -> dict:
    return {"id": f"a{i}", "action": action, "actor_email": email, "target_type": "auth",
            "target_id": None, "detail": {"ip": ip} if ip else {}, "created_at": f"{day}T10:{i % 60:02d}:00"}


class FakeTenancy:
    """Serves the tenancy lists the way the real routes do: paged, filtered by
    action and UTC day, with ``meta.total`` the count that matched."""

    def __init__(self, schools=(), events=()):
        self.schools = list(schools)
        self.events = list(events)  # newest first, as the route orders them
        self.calls: list[tuple[str, dict]] = []

    async def get(self, client, url, token, params=None):
        params = dict(params or {})
        self.calls.append((url, params))
        if url.endswith("/api/tenancy/schools"):
            rows = self.schools
        elif url.endswith("/api/tenancy/activity"):
            rows = self.events
            if params.get("action"):
                rows = [e for e in rows if e["action"] in params["action"]]
            if params.get("date_from"):
                rows = [e for e in rows if e["created_at"][:10] >= params["date_from"]]
            if params.get("date_to"):
                rows = [e for e in rows if e["created_at"][:10] <= params["date_to"]]
        else:
            return {"items": [], "meta": {"total": 0}}
        off, lim = int(params.get("offset", 0)), int(params.get("limit", 20))
        return {"items": rows[off:off + lim], "meta": {"total": len(rows)}}


@pytest.fixture
def tenancy(monkeypatch):
    fake = FakeTenancy()
    for mod in (engine, aggregator):
        monkeypatch.setattr(mod, "_get_strict", fake.get)
        monkeypatch.setattr(mod, "_get", fake.get)
    return fake


async def _run(key: str, filters: dict | None = None) -> dict:
    return await engine.generate(None, _Settings(), report=get_report(key), token="t",
                                 school_id=None, filters=filters or {}, generated_by="sa")


def _cards(result: dict) -> dict:
    return {c["label"]: c for c in result["summary"]}


# ---- Module Adoption --------------------------------------------------------

async def test_module_adoption_counts_the_modules_each_plan_switches_on(tenancy):
    tenancy.schools = [
        _school(0, None),                    # no limit: every module
        _school(1, ["library", "fees"]),
        _school(2, ["fees"]),
        _school(3, []),                      # core ERP only
    ]
    result = await _run("module.adoption")
    assert result["live"] is True
    by_label = {r["module"]: r for r in result["rows"]}
    label = {m.key: m.label for m in MODULES}
    assert by_label[label["fees"]]["schools"] == 3 and by_label[label["fees"]]["share"] == "75.0%"
    assert by_label[label["library"]]["schools"] == 2
    assert by_label[label["hostel"]]["schools"] == 1          # only the unlimited school
    assert len(result["rows"]) == len(MODULES)                 # the real catalog, not a fixed eight
    cards = _cards(result)
    assert cards["Schools"]["value"] == 4
    assert cards["Every Module"]["value"] == 1 and cards["Limited Plans"]["value"] == 3
    # Usage is not measured, and it says so instead of a number.
    assert cards["Module Usage"]["value"] == "—" and cards["Module Usage"]["note"] == "not recorded"
    # Archived tenants are not "schools on the platform".
    assert any(p.get("include_archived") == "false" for u, p in tenancy.calls if u.endswith("/schools"))


async def test_module_adoption_reads_past_the_first_hundred_schools(tenancy):
    tenancy.schools = [_school(i, ["fees"]) for i in range(130)]
    result = await _run("module.adoption")
    assert _cards(result)["Schools"]["value"] == 130


async def test_module_adoption_honours_the_plan_filter(tenancy):
    tenancy.schools = [_school(0, None), {**_school(1, ["fees"]), "plan": "premium"}]
    result = await _run("module.adoption", {"plan": "premium"})
    assert _cards(result)["Schools"]["value"] == 1


async def test_the_invented_adoption_table_is_gone():
    assert not hasattr(engine, "_MODULE_ADOPTION")


# ---- Custom Reports -----------------------------------------------------------

async def test_custom_platform_report_says_it_is_not_built(tenancy):
    assert "custom_platform" not in engine._HANDLERS
    result = await _run("custom_platform.builder")
    assert result["live"] is False
    assert all(c["value"] == "—" and c["note"] == "not built yet" for c in result["summary"])
    catalog = catalog_for(is_superadmin=True, has_school=False)
    tile = next(r for c in catalog["categories"] for r in c["reports"] if r["key"] == "custom_platform.builder")
    assert tile["live"] is False


# ---- Sign-in reports ---------------------------------------------------------

def _sign_in_log() -> list[dict]:
    ev: list[dict] = []
    # newest first
    ev.append(_event(0, "auth.login", "victim@x.com", "2026-11-20", "10.0.0.9"))
    ev += [_event(1 + i, "auth.login_failed", "victim@x.com", "2026-11-19", f"10.0.0.{i % 3}") for i in range(6)]
    ev += [_event(10 + i, "auth.login_failed", f"spray{i}@x.com", "2026-11-18", "203.0.113.5") for i in range(10)]
    ev.append(_event(30, "auth.logout", "ok@x.com", "2026-11-17"))
    ev.append(_event(31, "auth.login", "ok@x.com", "2026-11-17"))
    ev.append(_event(32, "school.created", "root@x.com", "2026-11-16"))
    ev.append(_event(33, "auth.login_failed", "typo@x.com", "2026-10-01"))
    return ev


async def test_login_activity_is_built_from_the_auth_events(tenancy):
    tenancy.events = _sign_in_log()
    result = await _run("security.login_activity")
    assert result["live"] is True
    cards = _cards(result)
    assert cards["Sign-ins"]["value"] == 2
    assert cards["Distinct Accounts"]["value"] == 2
    assert cards["Failed Attempts"]["value"] == 17
    assert cards["Sign-outs"]["value"] == 1
    assert cards["Last Sign-in"]["value"].startswith("2026-11-20")
    assert result["charts"][0]["points"] == [{"label": "2026-11-17", "value": 1}, {"label": "2026-11-20", "value": 1}]
    assert {r["event"] for r in result["rows"]} == {"Signed in", "Failed sign-in", "Signed out"}
    # Only the auth actions were asked for; the admin trail is not mixed in.
    assert all(r["account"] != "root@x.com" for r in result["rows"])


async def test_failed_login_report_counts_attempts_accounts_and_ips(tenancy):
    tenancy.events = _sign_in_log()
    result = await _run("security.failed_login", {"date_from": "2026-11-01"})
    cards = _cards(result)
    assert cards["Failed Attempts"]["value"] == 16          # the October one is outside the range
    assert cards["Accounts Tried"]["value"] == 11
    assert cards["Distinct IPs"]["value"] == 4
    assert cards["Most Tried"]["value"] == "victim@x.com"
    # The date range went to the service, not just onto the first page.
    assert any(p.get("date_from") == "2026-11-01" for u, p in tenancy.calls if u.endswith("/activity"))


async def test_suspicious_activity_flags_repeated_failures_by_account_and_ip(tenancy):
    tenancy.events = _sign_in_log()
    result = await _run("security.suspicious")
    rows = {(r["kind"], r["who"]): r for r in result["rows"]}
    assert set(rows) == {("Account", "victim@x.com"), ("IP address", "203.0.113.5")}
    assert rows[("Account", "victim@x.com")]["failed"] == 6
    assert rows[("Account", "victim@x.com")]["after"] == "yes"     # signed in on the 20th
    assert rows[("IP address", "203.0.113.5")]["spread"] == "10 account(s)"
    cards = _cards(result)
    assert cards["Flagged Accounts"]["value"] == 1 and cards["Flagged IPs"]["value"] == 1
    # The rule is stated on the report, not hidden in code.
    assert "5+" in cards["Flagged Accounts"]["note"]


async def test_nothing_flagged_is_an_empty_list_not_a_placeholder(tenancy):
    tenancy.events = [_event(0, "auth.login_failed", "a@x.com", "2026-11-19")]
    result = await _run("security.suspicious")
    assert result["live"] is True and result["rows"] == []
    assert _cards(result)["Flagged Accounts"]["value"] == 0


# ---- Paging the activity log -------------------------------------------------

async def test_user_activity_pages_through_the_whole_range(tenancy):
    tenancy.events = [_event(i, "school.updated", "root@x.com", "2026-11-10") for i in range(250)]
    result = await _run("user.activity", {"date_from": "2026-11-01", "date_to": "2026-11-30"})
    assert _cards(result)["Activity Events"]["value"] == 250
    offsets = [p["offset"] for u, p in tenancy.calls if u.endswith("/activity")]
    assert offsets == [0, 100, 200]


async def test_a_capped_walk_says_so_and_still_reports_the_true_total(tenancy, monkeypatch):
    monkeypatch.setattr(engine, "_ACTIVITY_CAP", 200)
    tenancy.events = [_event(i, "school.updated", "root@x.com", "2026-11-10") for i in range(450)]
    result = await _run("user.activity")
    card = result["summary"][0]
    assert card["value"] == 450
    assert "newest 200 of 450" in card["note"]


async def test_an_unanswered_activity_log_is_an_error_not_zero(monkeypatch):
    async def down(*a, **k):
        raise DownstreamUnavailable("down")
    monkeypatch.setattr(engine, "_get_strict", down)
    with pytest.raises(DownstreamUnavailable):
        await _run("security.failed_login")


# ---- Platform dashboard: which sources did not answer -------------------------

def _platform_stub(monkeypatch, down: set[str]):
    async def get(client, url, token, params=None):
        if "/tenancy/" in url and "tenancy" in down or "/payments/" in url and "payments" in down:
            raise DownstreamUnavailable("down")
        if "/tenancy/stats" in url:
            return {"schools": 12, "active_schools": 9, "members": 400, "people": 350}
        if "/payments/summary" in url:
            return {"total_collected": "72000", "total_billed": "100000", "outstanding": "28000", "invoices": 4}
        return None

    async def count(client, base, path, token):
        if path.startswith("/api/erp") and "erp" in down:
            raise DownstreamUnavailable("down")
        return 7

    monkeypatch.setattr(aggregator, "_get_strict", get)
    monkeypatch.setattr(aggregator, "_count_strict", count)


async def test_platform_lists_nothing_unavailable_when_every_source_answers(monkeypatch):
    _platform_stub(monkeypatch, set())
    out = await aggregator.build_platform(None, _Settings(), "t")
    assert out["unavailable"] == [] and out["schools"] == 12 and out["revenue"] == "72000"


async def test_platform_names_the_sources_that_did_not_answer(monkeypatch):
    _platform_stub(monkeypatch, {"tenancy", "payments", "erp"})
    out = await aggregator.build_platform(None, _Settings(), "t")
    # Named once each, even though erp is read twice (students and staff).
    assert out["unavailable"] == ["erp", "payments", "tenancy"]
    # The page still renders: the other fields keep their shape.
    assert out["schools"] == 0 and out["revenue"] == "0" and out["courses"] == 7
    assert PlatformOverview.model_validate(out).unavailable == ["erp", "payments", "tenancy"]
