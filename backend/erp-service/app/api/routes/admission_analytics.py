"""Admission campaigns, and how enquiries turn into admissions.

Campaigns are the school's pushes for enquiries (an ad, a hoarding, a fair) with
their cost. The analytics take the enquiries made in a period and follow each to
where it got: contacted (followed up, or moved past enquiry), applied (past the
enquiry stage), admitted (a student), or not interested; then count those by lead
source, by month, by the counsellor following them up, by campaign (against its
cost) and by class, with the average days from enquiry to admission.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import urllib.parse
import urllib.request
from datetime import date as date_cls
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import setting_rules
from app.api.deps import active_school_id, get_tenant_db, require

router = APIRouter(tags=["admission-analytics"])

_view = require(Permission.STUDENT_READ)
_edit = require(Permission.STUDENT_WRITE)

CHANNELS = ("newspaper", "hoarding", "social", "search", "event", "referral", "sms", "other")


class CampaignIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    channel: str = Field(default="other", pattern=r"^(newspaper|hoarding|social|search|event|referral|sms|other)$")
    start_on: date_cls | None = None
    end_on: date_cls | None = None
    cost: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("100000000"))
    notes: str | None = Field(default=None, max_length=1000)
    active: bool = True


def _camp(r: Any, leads: int = 0, enrolled: int = 0) -> dict:
    cost = float(r.cost or 0)
    return {
        "id": r.id, "name": r.name, "channel": r.channel,
        "start_on": r.start_on.isoformat() if r.start_on else None, "end_on": r.end_on.isoformat() if r.end_on else None,
        "cost": cost, "notes": r.notes, "active": r.active, "leads": leads, "enrolled": enrolled,
        "cost_per_lead": round(cost / leads, 2) if leads and cost else None,
        "cost_per_admission": round(cost / enrolled, 2) if enrolled and cost else None,
    }


_CAMP_COLS = "id::text, name, channel, start_on, end_on, cost, notes, active"


@router.get("/api/erp/admission-campaigns")
async def list_campaigns(
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    counts = {r.c: r for r in (await db.execute(text(
        "SELECT extra->'lead'->>'campaign_id' AS c, COUNT(*) AS leads, "
        "COUNT(*) FILTER (WHERE stage = 'enrolled' OR enrolled_student_id IS NOT NULL) AS enrolled "
        "FROM admission_applications WHERE extra->'lead'->>'campaign_id' IS NOT NULL GROUP BY 1"
    ))).all()}
    rows = (await db.execute(text(f"SELECT {_CAMP_COLS} FROM admission_campaigns ORDER BY active DESC, start_on DESC NULLS LAST, name"))).all()
    return [_camp(r, int(counts[r.id].leads) if r.id in counts else 0, int(counts[r.id].enrolled) if r.id in counts else 0) for r in rows]


def _check_dates(body: CampaignIn) -> None:
    if body.start_on and body.end_on and body.end_on < body.start_on:
        raise ValidationError("The campaign ends before it starts")


@router.post("/api/erp/admission-campaigns", status_code=status.HTTP_201_CREATED)
async def create_campaign(
    body: CampaignIn,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    _check_dates(body)
    if (await db.execute(text("SELECT 1 FROM admission_campaigns WHERE lower(name) = lower(:n)"), {"n": body.name.strip()})).first():
        raise ValidationError("A campaign with this name already exists")
    r = (await db.execute(text(
        "INSERT INTO admission_campaigns (school_id, name, channel, start_on, end_on, cost, notes, active) "
        f"VALUES (:s, :n, :c, :a, :b, :cost, :notes, :act) RETURNING {_CAMP_COLS}"
    ), {"s": active_school_id(principal), "n": body.name.strip(), "c": body.channel, "a": body.start_on, "b": body.end_on,
        "cost": body.cost, "notes": (body.notes or "").strip() or None, "act": body.active})).one()
    return _camp(r)


@router.put("/api/erp/admission-campaigns/{campaign_id}")
async def update_campaign(
    campaign_id: str,
    body: CampaignIn,
    _: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    _check_dates(body)
    if (await db.execute(text("SELECT 1 FROM admission_campaigns WHERE lower(name) = lower(:n) AND id <> CAST(:id AS uuid)"),
                         {"n": body.name.strip(), "id": campaign_id})).first():
        raise ValidationError("A campaign with this name already exists")
    r = (await db.execute(text(
        "UPDATE admission_campaigns SET name = :n, channel = :c, start_on = :a, end_on = :b, cost = :cost, notes = :notes, "
        f"active = :act, updated_at = now() WHERE id = CAST(:id AS uuid) RETURNING {_CAMP_COLS}"
    ), {"n": body.name.strip(), "c": body.channel, "a": body.start_on, "b": body.end_on, "cost": body.cost,
        "notes": (body.notes or "").strip() or None, "act": body.active, "id": campaign_id})).first()
    if r is None:
        raise NotFoundError("Campaign not found")
    return _camp(r)


# What an enquiry got to. "Contacted" counts any follow-up recorded past "new", or any
# move past the enquiry stage (a family that applied was evidently reached).
_ENROLLED = "(a.stage = 'enrolled' OR a.enrolled_student_id IS NOT NULL)"
_APPLIED = f"(a.stage <> 'enquiry' OR {_ENROLLED})"
_CONTACTED = f"(COALESCE(a.extra->'follow'->>'status', 'new') NOT IN ('new') OR {_APPLIED})"
_LOST = f"(a.extra->'follow'->>'status' = 'not_interested' AND NOT {_APPLIED})"


def _metrics(r: Any) -> dict:
    n = int(r.n)
    return {
        "enquiries": n, "contacted": int(r.contacted), "applied": int(r.applied), "enrolled": int(r.enrolled), "lost": int(r.lost),
        "conversion_rate": round(int(r.enrolled) / n * 100, 1) if n else None,
        "contact_rate": round(int(r.contacted) / n * 100, 1) if n else None,
    }


_AGG = (
    f"COUNT(*) AS n, COUNT(*) FILTER (WHERE {_CONTACTED}) AS contacted, COUNT(*) FILTER (WHERE {_APPLIED}) AS applied, "
    f"COUNT(*) FILTER (WHERE {_ENROLLED}) AS enrolled, COUNT(*) FILTER (WHERE {_LOST}) AS lost"
)


@router.get("/api/erp/admission-analytics")
async def analytics(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    t = date_to or date_cls.today()
    f = date_from or date_cls(t.year if t.month >= 4 else t.year - 1, 4, 1)
    if t < f:
        raise ValidationError("The end date is before the start date")
    p = {"f": f, "t": t}
    w = "a.created_at::date BETWEEN :f AND :t"
    total = _metrics((await db.execute(text(f"SELECT {_AGG} FROM admission_applications a WHERE {w}"), p)).one())

    async def by(key_sql: str, order: str = "n DESC") -> list[dict]:
        rows = (await db.execute(text(
            f"SELECT {key_sql} AS k, {_AGG} FROM admission_applications a WHERE {w} GROUP BY 1 ORDER BY {order}"
        ), p)).all()
        return [{"key": r.k, **_metrics(r)} for r in rows]

    by_source = await by("a.source")
    by_month = await by("to_char(a.created_at, 'YYYY-MM')", "k")
    by_counsellor = await by("COALESCE(NULLIF(a.extra->'lead'->>'assigned_to', ''), 'Unassigned')")
    by_class = await by("COALESCE(NULLIF(a.class_applied, ''), 'Not given')")
    by_contact = await by("COALESCE(a.extra->'lead'->>'contact_mode', 'not recorded')")
    camps = {r.id: r for r in (await db.execute(text(f"SELECT {_CAMP_COLS} FROM admission_campaigns"))).all()}
    by_campaign = []
    for row in await by("a.extra->'lead'->>'campaign_id'"):
        c = camps.get(row["key"]) if row["key"] else None
        if row["key"] and c is None:
            continue  # a campaign since removed
        cost = float(c.cost) if c else 0.0
        by_campaign.append({
            **row, "key": c.name if c else "No campaign", "campaign_id": row["key"], "cost": cost,
            "cost_per_lead": round(cost / row["enquiries"], 2) if c and cost and row["enquiries"] else None,
            "cost_per_admission": round(cost / row["enrolled"], 2) if c and cost and row["enrolled"] else None,
        })
    # Days from the enquiry to the student. A direct admission (Start Admission) writes its pipeline row a moment
    # AFTER the student, so `st.created_at >= a.created_at` left every one of them out and three admissions read
    # "—" (sheet round 9, BUG-62): within a day either side counts, as 0 days at least. A student who was on the
    # roll long before the row (Backfill enrolled) has no enquiry to time and stays out.
    timed = (await db.execute(text(
        f"SELECT AVG(GREATEST(st.created_at::date - a.created_at::date, 0)) AS d, COUNT(*) AS n FROM admission_applications a "
        f"JOIN students st ON st.id = a.enrolled_student_id WHERE {w} AND st.created_at >= a.created_at - interval '1 day'"
    ), p)).one()
    days = timed.d
    return {
        "from": f.isoformat(), "to": t.isoformat(), "total": total,
        "avg_days_to_admit": round(float(days), 1) if days is not None else None,
        "admitted_timed": int(timed.n or 0),
        "by_source": by_source, "by_month": by_month, "by_counsellor": by_counsellor,
        "by_campaign": by_campaign, "by_class": by_class, "by_contact_mode": by_contact,
    }



# --------------------------------------------------------------------------- catchment

# Where a family lives, as a place key: a six-digit pincode where there is one,
# else the town. Students carry it in their profile (Start Admission's City and
# Pincode); enquiries in extra.address.
_PIN = re.compile(r"\b([1-9][0-9]{5})\b")
_UA = os.getenv("GEOCODER_USER_AGENT") or "SkolarBot-ERP/1.0 (admissions catchment map; https://skolarbot.com)"
_GEOCODER = os.getenv("GEOCODER_URL") or "https://nominatim.openstreetmap.org/search"


def _pin_of(pincode: str | None, locality: str | None = None) -> str:
    pin = (pincode or "").strip()
    if not _PIN.fullmatch(pin):
        m = _PIN.search(locality or "")
        pin = m.group(1) if m else ""
    return pin


def _town_of(city: str | None) -> str:
    return re.sub(r"\s+", " ", (city or "").strip()).title()


def _place(pincode: str | None, city: str | None, locality: str | None = None, group: str = "pincode") -> tuple[str, str] | None:
    """The area a family is counted in. By pincode (the default): its pincode, else its town. By town: its town,
    else its pincode. Either way every area is one kind of thing, said in its `kind` (sheet round 9, BUG-67)."""
    pin, town = _pin_of(pincode, locality), _town_of(city)
    if group == "town" and town:
        return f"city:{town.lower()}", town
    if pin:
        return f"pin:{pin}", pin
    if town:
        return f"city:{town.lower()}", town
    return None


def school_point(profile: dict | None, address: str | None, city: str | None
                 ) -> tuple[tuple[float, float] | None, str, str | None, str | None]:
    """Where the school sits on the catchment map, best first (sheet round 10, BUG-68):

    1. the map location saved in School Profile (latitude and longitude): exact;
    2. the centre of School Profile's Pincode;
    3. the centre of a pincode found in its address;
    4. the centre of its city.

    Returns (exact point or None, pincode or "", where the pincode came from
    ("profile" / "address" / None), the place key to look up or None). With
    nothing saved in the profile it is what round 9 did, unchanged."""
    exact = setting_rules.school_location(profile)
    pin = setting_rules.school_pincode(profile)
    pin_from = "profile" if pin else None
    if not pin:
        pin = _pin_of(None, address)
        pin_from = "address" if pin else None
    key = (f"pin:{pin}" if pin else f"city:{city.strip().lower()}" if city and city.strip() else None)
    return exact, pin, pin_from, (None if exact else key)


@router.get("/api/erp/admission-analytics/catchment")
async def catchment(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    group: str = Query(default="pincode", pattern=r"^(pincode|town)$"),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Students (active) and the enquiries of a period by where they live, with the
    place's coordinates where they have been looked up, and which have not been."""
    t = date_to or date_cls.today()
    f = date_from or date_cls(t.year if t.month >= 4 else t.year - 1, 4, 1)
    areas: dict[str, dict] = {}
    unplaced = {"students": 0, "enquiries": 0}

    towns: dict[str, dict[str, int]] = {}

    def area(key: str, label: str, city: str | None = None) -> dict:
        # The towns typed on an area's records, so a pincode area is named by its town too ("Noida", 201301).
        t = _town_of(city)
        if t and key.startswith("pin:"):
            towns.setdefault(key, {})[t] = towns.setdefault(key, {}).get(t, 0) + 1
        return areas.setdefault(key, {"key": key, "label": label, "kind": "pincode" if key.startswith("pin:") else "town",
                                      "students": 0, "enquiries": 0, "enrolled": 0, "by_month": {}})

    def bump(a: dict, month: str, field: str) -> None:
        # Month by month, for the replay: a student admitted before the period counts as "before".
        b = a["by_month"].setdefault(month, {"students": 0, "enquiries": 0, "enrolled": 0})
        b[field] += 1

    first_month = f"{f:%Y-%m}"

    for r in (await db.execute(text(
        "SELECT profile->>'pincode' AS pin, profile->>'city' AS city, profile->>'address' AS addr, "
        "to_char(COALESCE(orig_admission_date, created_at::date), 'YYYY-MM') AS m FROM students WHERE status = 'active'"
    ))).all():
        pl = _place(r.pin, r.city, r.addr, group)
        if pl:
            a = area(*pl, r.city)
            a["students"] += 1
            bump(a, r.m if r.m and r.m >= first_month else "before", "students")
        else:
            unplaced["students"] += 1
    for r in (await db.execute(text(
        "SELECT extra->'address'->>'pincode' AS pin, extra->'address'->>'city' AS city, extra->'address'->>'locality' AS loc, "
        "(stage = 'enrolled' OR enrolled_student_id IS NOT NULL) AS won, to_char(created_at, 'YYYY-MM') AS m "
        "FROM admission_applications WHERE created_at::date BETWEEN :f AND :t"
    ), {"f": f, "t": t})).all():
        pl = _place(r.pin, r.city, r.loc, group)
        if pl:
            a = area(*pl, r.city)
            a["enquiries"] += 1
            a["enrolled"] += 1 if r.won else 0
            bump(a, r.m, "enquiries")
            if r.won:
                bump(a, r.m, "enrolled")
        else:
            unplaced["enquiries"] += 1
    school = (await db.execute(text("SELECT name, city, address FROM schools WHERE id = CAST(:s AS uuid)"), {"s": active_school_id(principal)})).first()
    profile = (await db.execute(text(
        "SELECT value FROM school_settings WHERE key = 'general' AND school_id = CAST(:s AS uuid)"
    ), {"s": active_school_id(principal)})).scalar_one_or_none()
    # Distances are measured from the school, so the page says how it was placed (sheet round 9 and 10, BUG-68).
    exact, school_pin, pin_from, school_key = school_point(profile if isinstance(profile, dict) else None,
                                                           school.address if school else None,
                                                           school.city if school else None)
    keys = list(areas) + ([school_key] if school_key else [])
    known = {r.key: r for r in (await db.execute(text(
        "SELECT key, lat, lng, found, label FROM geo_places WHERE key = ANY(:k)"
    ), {"k": keys})).all()} if keys else {}
    out = []
    for a in sorted(areas.values(), key=lambda x: -(x["students"] + x["enquiries"])):
        g = known.get(a["key"])
        out.append({**a, "conversion_rate": round(a["enrolled"] / a["enquiries"] * 100, 1) if a["enquiries"] else None,
                    "lat": g.lat if g and g.found else None, "lng": g.lng if g and g.found else None,
                    "looked_up": g is not None, "found": bool(g and g.found),
                    "town": max(towns[a["key"]].items(), key=lambda kv: kv[1])[0] if a["key"] in towns else None,
                    # The geocoder's name for the place, cut to its first two parts ("Bengaluru, Bangalore North").
                    "place": ", ".join((g.label or "").split(", ")[:2]) if g and g.found else None})
    sg = known.get(school_key) if school_key else None
    school_lat, school_lng = exact if exact else ((sg.lat, sg.lng) if sg and sg.found else (None, None))
    months, m = [], date_cls(f.year, f.month, 1)
    while m <= t and len(months) < 60:
        months.append(f"{m:%Y-%m}")
        m = date_cls(m.year + (m.month == 12), m.month % 12 + 1, 1)
    return {
        "from": f.isoformat(), "to": t.isoformat(), "areas": out, "unplaced": unplaced, "months": months,
        "pending": [a["key"] for a in out if not a["looked_up"]] + ([school_key] if school_key and sg is None else []),
        "group": group,
        "school": {"name": school.name if school else None, "city": school.city if school else None,
                   # "location": the map location saved in School Profile, exact; else the centre of a pincode
                   # ("pincode_from": School Profile's Pincode, or one found in the address); else the city's centre.
                   "placed_by": ("pincode" if school_pin else "city") if school_key else "location" if exact else None,
                   "pincode": school_pin or None, "pincode_from": pin_from,
                   "lat": school_lat, "lng": school_lng},
    }


class GeocodeIn(BaseModel):
    keys: list[str] = Field(min_length=1, max_length=50)


def _lookup(key: str) -> tuple[float, float, str] | None:
    """One OpenStreetMap geocoder request for a place key. Blocking."""
    kind, _, value = key.partition(":")
    params = {"format": "json", "limit": "1", "countrycodes": "in"}
    if kind == "pin":
        params["postalcode"] = value
    else:
        params["q"] = value
    req = urllib.request.Request(f"{_GEOCODER}?{urllib.parse.urlencode(params)}", headers={"User-Agent": _UA, "Accept-Language": "en"})
    with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310 - fixed geocoder URL
        hits = json.loads(resp.read() or b"[]")
    if not hits:
        return None
    h = hits[0]
    return float(h["lat"]), float(h["lon"]), str(h.get("display_name", ""))[:300]


@router.post("/api/erp/admission-analytics/catchment/geocode")
async def geocode(
    body: GeocodeIn,
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Look up to eight places not yet on the map, a second apart (the geocoder's usage
    policy), and keep what it says. Only pincodes and town names are sent."""
    wanted = [k for k in dict.fromkeys(body.keys) if re.fullmatch(r"pin:[1-9][0-9]{5}|city:[^:]{1,120}", k)]
    have = {r[0] for r in (await db.execute(text("SELECT key FROM geo_places WHERE key = ANY(:k)"), {"k": wanted})).all()} if wanted else set()
    todo = [k for k in wanted if k not in have][:8]
    done, failed = 0, 0
    for i, key in enumerate(todo):
        if i:
            await asyncio.sleep(1.1)
        try:
            hit = await asyncio.to_thread(_lookup, key)
        except Exception:  # noqa: BLE001 - offline or refused: try again on a later call
            failed += 1
            continue
        await db.execute(text(
            "INSERT INTO geo_places (key, lat, lng, label, found) VALUES (:k, :lat, :lng, :label, :found) "
            "ON CONFLICT (key) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, label = EXCLUDED.label, "
            "found = EXCLUDED.found, looked_up_at = now()"
        ), {"k": key, "lat": hit[0] if hit else None, "lng": hit[1] if hit else None, "label": hit[2] if hit else None, "found": hit is not None})
        done += 1
    return {"looked_up": done, "failed": failed, "remaining": max(0, len([k for k in wanted if k not in have]) - done - failed)}
