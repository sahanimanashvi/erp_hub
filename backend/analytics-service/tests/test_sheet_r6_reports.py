"""Principal Reports, bug sheet round 6, the server half.

BUG-009 (old numbering) "the report tabs are confusing and seem unnecessary":
Transport, Hostel, Certificate and Custom Reports were tabs whose every report
was not built, and Custom Report ran the Academic handler, so its tab showed the
Exam Result Summary under another name, flagged live. The catalog now says Custom
Report is not built, and the portal lists only categories with a built report
(the portal half is ERP_SMS/tests/portals/test_sheet_r6_reports.py).
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

from app.reports import catalog, engine


def _school_catalog() -> dict:
    return catalog.catalog_for(is_superadmin=False, has_school=True)


def test_bug009_custom_report_is_not_built() -> None:
    rep = catalog.get_report("custom.builder")
    assert rep is not None and rep.live is False
    # It is not run through the Academic handler any more ...
    assert "custom" not in engine._HANDLERS
    # ... so it says it is not built instead of showing another report's figures.
    ctx = {"client": None, "settings": SimpleNamespace(), "token": "t", "report": rep, "filters": {}, "counts": {}}
    body = asyncio.run(engine._h_representative(ctx))
    assert body["live"] is False and body["charts"] == []
    assert "not built yet" in body["rows"][0]["note"]


def test_bug009_the_tabs_without_a_built_report() -> None:
    empty = {c["key"] for c in _school_catalog()["categories"] if not any(r["live"] for r in c["reports"])}
    # These are the tabs the portal no longer lists; every other one opens on reports.
    assert empty == {"transport", "hostel", "certificate", "custom"}


def test_bug009_the_tabs_that_stay_each_hold_a_built_report() -> None:
    cats = {c["key"]: c for c in _school_catalog()["categories"]}
    for key in ("overview", "academic", "attendance", "fees", "admission", "staff_hr", "homework",
                "communication", "library", "inventory"):
        assert any(r["live"] for r in cats[key]["reports"]), key
