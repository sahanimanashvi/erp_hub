"""Phase 4 — Early-Warning: the first AI feature built on the Student-360.

Surfaces the students who need attention across attendance, grades and fees —
the highest-value, lowest-cost feature. v1 fans the 360 out over the roster
(bounded), so it stays cheap on a demo school; a later phase reads materialised
profiles so this becomes a single indexed query. `scanned`/`capped` make the
bound explicit — coverage is never silently truncated.
"""
from __future__ import annotations

import asyncio
from functools import partial

import httpx

from app.aggregator import _get
from app.narrate import cache_stats, narrate
from app.settings import AnalyticsSettings
from app.store import list_at_risk
from app.store import save_names as store_save_names
from app.student360 import build_student_360
from skolar_common.logging import get_logger

log = get_logger("earlywarning")

# high first, then watch — ok students are dropped from the list.
_RISK_ORDER = {"high": 0, "watch": 1, "ok": 2}


def build_early_warning_cached(
    limit: int = 100, *, school_id: str | None = None, bypass: bool = False
) -> dict:
    """Phase 4-cost: at-risk list from ONE indexed store query (not an HTTP
    fan-out), with a cached one-line reason per student. This is the cheap
    default — cost is bounded by the cache + small-model routing in `narrate`.

    ``school_id``/``bypass`` carry the caller's RLS scope into the store query.
    """
    at_risk = list_at_risk(limit, school_id=school_id, bypass=bypass)
    for a in at_risk:
        a["why"] = narrate(a)
    return {
        "at_risk": at_risk,
        "counts": {
            "high": sum(1 for a in at_risk if a["risk"] == "high"),
            "watch": sum(1 for a in at_risk if a["risk"] == "watch"),
        },
        "source": "materialised-store",
        "cache": cache_stats(),
    }


def student_name(row: dict) -> str:
    """What to call a student, from a roster row. Same rule as student360."""
    name = " ".join(x for x in (row.get("first_name"), row.get("last_name")) if x).strip()
    return name or str(row.get("admission_no") or "").strip()


async def fill_missing_names(
    client: httpx.AsyncClient,
    s: AnalyticsSettings,
    token: str,
    at_risk: list[dict],
    *,
    school_id: str | None = None,
    bypass: bool = False,
) -> None:
    """Give the at-risk rows the names the store does not have yet.

    The cached list is folded from bus events, and no event carries a name — so
    a freshly materialised profile has `name` NULL and the dashboard panel had
    nothing to show but the uuid. The roster knows; ask it once, then write the
    answers back to the store (`save_names`), so this costs nothing from the
    second request on and nothing at all for a school whose rows are filled.

    Reads the roster a page at a time and stops as soon as every missing id is
    accounted for, so the common case — a handful of at-risk students in a small
    school — is one call. Best effort throughout: a roster that cannot be read
    leaves the rows exactly as they were rather than failing the panel.
    """
    missing = {str(a["student_id"]) for a in at_risk if not (a.get("name") or "").strip()}
    if not missing:
        return

    page_size = 100
    found: dict[str, str] = {}
    offset = 0
    # Bounded: the roster is read until the names are found or it runs out, and
    # never more than 5,000 students deep — an unbounded walk on a large school
    # is exactly the cost the materialised store exists to avoid.
    while missing and offset < 5000:
        page = await _get(
            client,
            f"{s.erp_service_url}/api/erp/students",
            token,
            {"limit": page_size, "offset": offset},
        )
        batch = page.get("items") or [] if isinstance(page, dict) else (page or [])
        for row in batch:
            sid = str(row.get("id") or "")
            if sid in missing:
                name = student_name(row)
                if name:
                    found[sid] = name
                missing.discard(sid)
        if len(batch) < page_size:
            break
        offset += page_size

    if not found:
        return
    for a in at_risk:
        name = found.get(str(a["student_id"]))
        if name:
            a["name"] = name
    try:
        await asyncio.to_thread(
            partial(store_save_names, found, school_id=school_id, bypass=bypass)
        )
    except Exception:  # noqa: BLE001 — a cache write must never fail the panel
        log.warning("early_warning_name_cache_failed", extra={"count": len(found)})


async def build_early_warning(
    client: httpx.AsyncClient, s: AnalyticsSettings, token: str, limit: int = 50
) -> dict:
    # The roster is PAGED, because /api/erp/students caps limit at 100.
    #
    # This asked for `limit` in one call. Any limit above 100 is a 422, which
    # _get degrades to empty — so the scan found no students, scanned nobody,
    # and returned "0 high, 0 watch". Not an error: a clean bill of health for a
    # school it never looked at. The principal portal's own early-warning page
    # asks for 150, so that page has been reporting nothing at all.
    page_size = 100
    students: list[dict] = []
    roster_total = 0
    for offset in range(0, max(limit, 1), page_size):
        page = await _get(
            client,
            f"{s.erp_service_url}/api/erp/students",
            token,
            {"limit": min(page_size, limit - offset), "offset": offset},
        )
        if isinstance(page, dict):
            batch = page.get("items") or []
            roster_total = int(page.get("meta", {}).get("total", 0)) or roster_total
        else:
            batch = page or []
        students.extend(batch)
        if len(batch) < page_size:
            break
    roster_total = roster_total or len(students)

    ids = [st.get("id") for st in students if st.get("id")][:limit]

    # Hand each profile the roster row we already have, and share one homework
    # summary per section.
    #
    # The scan was 5 HTTP calls per student: an identity read for a student we
    # had just listed, and a section-scoped homework summary asked once per
    # student rather than once per section. Passing both through takes it to 3
    # per student plus one per distinct section — for 391 students across 49
    # sections that is roughly 1,955 calls down to about 1,222.
    by_id = {st.get("id"): st for st in students}
    section_cache: dict = {}
    profiles = await asyncio.gather(
        *[
            build_student_360(
                client, s, token, sid,
                student=by_id.get(sid),
                section_cache=section_cache,
            )
            for sid in ids
        ]
    )

    at_risk = [p for p in profiles if p.get("found") and p.get("risk") in ("high", "watch")]
    at_risk.sort(key=lambda p: (_RISK_ORDER.get(p["risk"], 9), -len(p.get("flags", []))))

    return {
        "at_risk": at_risk,
        "counts": {
            "high": sum(1 for p in at_risk if p["risk"] == "high"),
            "watch": sum(1 for p in at_risk if p["risk"] == "watch"),
        },
        "scanned": len(ids),
        "roster_total": roster_total,
        "capped": roster_total > len(ids),  # true when we didn't scan everyone (cost bound)
    }
