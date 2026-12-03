"""Admissions since go-live: four intakes of enquiries, applications and receipts.

Every pupil admitted after the March 2024 import (s02 gave them their admission
date and first class) came through the funnel: an enquiry some weeks before, the
application form bought and returned, an interaction or entrance test, an offer,
and enrolment on the day their student record was made - stage ``enrolled`` with
``enrolled_student_id``, the form fee, the registration fee and the seat
confirmation paid. A fifth of them walked in and were admitted on the spot (Start
Admission mirrors those as walk_in / enrolled, admissions/start/page.tsx:403).

Around them, the families who enquired and did not join - lost at each stage,
followed up and closed as not interested. The 2027-28 intake is open now:
enquiries since October with follow-ups due, forms sold, interactions booked and
a few offers with the registration paid and a seat reserved.

Payments write what _refresh_state would (admission_payments.py:121-155): the
form's number and sale date, seat confirmed by a seat payment, fee_status.
Campaigns per intake are linked from extra.lead.campaign_id.
"""
from __future__ import annotations

from datetime import date, timedelta

import people_data as P
from ctx import Ctx
from demo import BOYS, GIRLS, SURNAMES
from s15_ids import Series, drop_stale, free_numbers, numbering, put_many, sid

GO_LIVE = date(2024, 3, 22)
FORM_FEE, REG_FEE, SEAT_FEE = 500, 3000, 15000
SOURCES = [("Newspaper", "Deccan Herald and The Hindu education supplements"),
           ("Social Media", "Instagram and Facebook campaigns"), ("Hoarding", "Hoardings at Hope Farm and Marathahalli"),
           ("Open House", "School tours and open house days"), ("Sibling", "Brother or sister already at Green Valley")]
SLUG = {"Newspaper": "newspaper", "Social Media": "social_media", "Hoarding": "hoarding", "Open House": "open_house",
        "Sibling": "sibling"}
# What a family asks for at the front desk, and how often.
CLASS_WANT = (["Nursery"] * 26 + ["LKG"] * 8 + ["UKG"] * 4 + ["Class 1"] * 14 + ["Class 2"] * 4 + ["Class 3"] * 4 +
              ["Class 4"] * 3 + ["Class 5"] * 4 + ["Class 6"] * 6 + ["Class 7"] * 3 + ["Class 8"] * 4 +
              ["Class 9"] * 4 + ["Class 11"] * 12)
LOST_REASONS = ["Chose a school closer to home", "Fees above budget", "Wanted state board", "Seat not available "
                "in the class asked for", "Relocating out of Bengaluru", "Did not respond to follow-ups",
                "Chose a school with a larger campus", "Admitted elsewhere before our interaction date"]


def campaigns(ctx: Ctx) -> dict[str, list[tuple[str, str]]]:
    """Per intake: [(campaign id, slug of the source it brings)]."""
    out: dict[str, list] = {}
    for y in (2024, 2025, 2026, 2027):
        intake = f"{y}-{(y + 1) % 100:02d}"
        rows = [(f"Deccan Herald - Admissions {intake}", "newspaper", date(y - 1, 11, 15), date(y, 1, 31), 45000),
                (f"Instagram & Facebook - Admissions {intake}", "social", date(y - 1, 10, 1), date(y, 3, 31), 60000),
                (f"Hoarding at Hope Farm Junction - {intake}", "hoarding", date(y - 1, 11, 1), date(y, 2, 28), 80000),
                (f"Google Search Ads - {intake}", "search", date(y - 1, 10, 15), date(y, 4, 30), 40000),
                (f"Open House - December {y - 1}", "event", date(y - 1, 12, 7), date(y - 1, 12, 8), 25000),
                (f"Parent Referral Programme - {intake}", "referral", date(y - 1, 10, 1), date(y, 6, 30), 0)]
        if y == 2024:
            rows = rows[3:4] + rows[5:]          # the school came onto Skolar mid-way through this intake
        for name, channel, start, end, cost in rows:
            if start > ctx.today:
                continue
            cid = ctx.one("""
                INSERT INTO admission_campaigns (school_id, name, channel, start_on, end_on, cost, notes, active, created_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (school_id, name) DO UPDATE
                  SET channel=EXCLUDED.channel, start_on=EXCLUDED.start_on, end_on=EXCLUDED.end_on,
                      cost=EXCLUDED.cost, active=EXCLUDED.active
                RETURNING id""", (ctx.school, name, channel, start, end, cost,
                                  "Referral rewards are a fee credit, not a cash cost" if channel == "referral" else None,
                                  end >= ctx.today, ctx.at(max(start - timedelta(days=10), GO_LIVE), 11)))
            slug = {"newspaper": "newspaper", "social": "social_media", "hoarding": "hoarding", "search": "website",
                    "event": "open_house", "referral": "referral"}[channel]
            out.setdefault(intake, []).append((str(cid), slug, start, end))
            ctx.count("campaigns")
    return out


def run(ctx: Ctx) -> None:
    for name, desc in SOURCES:
        ctx.record("enquiry-sources", {"name": name}, {"description": desc, "status": "Active"},
                   created=ctx.at(date(2024, 3, 26), 11))
    camp = campaigns(ctx)
    desk = [r[0] for r in ctx.all("""SELECT first_name||' '||coalesce(last_name,'') FROM staff
                                      WHERE school_id=%s AND designation='Front Office Executive' ORDER BY employee_no""",
                                  (ctx.school,))] or ["Front Office"]
    admitted = ctx.dicts("""
        SELECT s.id, s.admission_no, s.first_name, coalesce(s.last_name,'') AS last_name, s.gender,
               s.orig_admission_date AS joined, s.profile, c.name AS class, y.name AS year
          FROM students s
          JOIN LATERAL (SELECT e.* FROM student_enrollments e JOIN academic_years ay ON ay.id=e.academic_year_id
                         WHERE e.student_id=s.id ORDER BY ay.start_date LIMIT 1) e ON true
          JOIN academic_years y ON y.id=e.academic_year_id JOIN classes c ON c.id=e.class_id
         WHERE s.school_id=%s AND s.orig_admission_date >= %s AND s.admission_no NOT LIKE 'QA%%'
         ORDER BY s.orig_admission_date, s.admission_no""", (ctx.school, GO_LIVE))
    apps: list[dict] = []
    for st in admitted:
        intake = st["year"]                       # admitted into their first session on Skolar
        joined = st["joined"]
        p = st["profile"] or {}
        arng = ctx.rng(f"app:{st['id']}")
        direct = arng.random() < 0.2
        parts = (p.get("address") or "").split(", ")
        apps.append({
            "key": f"student:{st['id']}", "intake": intake, "name": f"{st['first_name']} {st['last_name']}".strip(),
            "class": st["class"], "parent": p.get("fatherName") or "", "phone": p.get("fatherContact") or "",
            "email": p.get("parentEmail") or "", "student": st["id"], "outcome": "enrolled", "direct": direct,
            "joined": joined, "rng": arng,
            "address": {"locality": parts[-2] if len(parts) >= 2 else "Whitefield", "city": "Bengaluru",
                        "pincode": p.get("pincode") or "560066"},
        })
    # Families who enquired and did not join, ~2.4 for every admission; and the open 2027-28 intake.
    joined_by_intake: dict[str, int] = {}
    for a in apps:
        joined_by_intake[a["intake"]] = joined_by_intake.get(a["intake"], 0) + 1
    for intake, n in sorted(joined_by_intake.items()):
        y = int(intake[:4])
        for i in range(int(n * 2.4)):
            lrng = ctx.rng(f"lost:{intake}:{i}")
            on = date(y - 1, 10, 1) + timedelta(days=lrng.randint(0, 250))
            if on < GO_LIVE:
                on = GO_LIVE + timedelta(days=lrng.randint(0, 80))
            apps.append(_prospect(f"lost:{intake}:{i}", intake, on, lrng, "lost"))
    # The 2027-28 pipeline two months in: about as many families as this year's intake.
    for i in range(round(joined_by_intake.get(ctx.current.name, 60) * 1.15)):
        orng = ctx.rng(f"open:2027-28:{i}")
        on = date(2026, 10, 1) + timedelta(days=orng.randint(0, (ctx.today - date(2026, 10, 1)).days))
        apps.append(_prospect(f"open:2027-28:{i}", "2027-28", on, orng, "open"))

    # Number applications per intake in the order they came in, as _next_application_no does.
    for a in apps:
        a["created"] = _enquiry_date(a)
    apps.sort(key=lambda a: (a["created"], a["key"]))
    seq: dict[str, int] = {}
    form_no, receipt = Series("FORM"), Series("AR")
    rows, pays = [], []
    for a in apps:
        token = a["intake"][:4]
        seq[token] = seq.get(token, 0) + 1
        a["no"] = f"ADM-{token}-{seq[token]:03d}"
        rows.append(_row(ctx, a, camp.get(a["intake"], []), desk, form_no))
    # Receipts in the order the money came in.
    for a in apps:
        pays += [(p["on"], a, p) for p in a.get("payments", [])]
    pays.sort(key=lambda t: (t[0], t[1]["no"], t[2]["kind"]))
    pay_rows = []
    for on, a, p in pays:
        rno = receipt.next(on)
        pay_rows.append((sid("admission-pay", a["key"], p["kind"]), sid("application", a["key"]), rno, p["kind"],
                         p["amount"], p["method"], p.get("ref"), on, a["parent"] or a["name"], a["name"], a["class"],
                         p.get("notes"), p.get("status", "paid"), p.get("cancelled_reason"),
                         ctx.at(on, 15) if p.get("status") == "cancelled" else None, ctx.principal, ctx.at(on, 11, 40)))
    app_ids = [r[0] for r in rows]
    pay_ids = [r[0] for r in pay_rows]
    drop_stale(ctx, "admission_payments", pay_ids, "application_id = ANY(%s)", (app_ids,))
    free_numbers(ctx, "admission_payments", "receipt_no", pay_ids)
    free_numbers(ctx, "admission_applications", "application_no", app_ids)
    put_many(ctx, "admission_applications", ["id", "application_no", "academic_year", "applicant_name", "class_applied",
                                             "parent_name", "phone", "email", "source", "stage", "doc_status",
                                             "missing_docs", "fee_status", "notes", "enrolled_student_id", "extra",
                                             "created_at", "updated_at"], rows)
    put_many(ctx, "admission_payments", ["id", "application_id", "receipt_no", "kind", "amount", "method", "reference",
                                         "paid_on", "payer_name", "applicant_name", "class_applied", "notes", "status",
                                         "cancelled_reason", "cancelled_at", "collected_by", "created_at"], pay_rows)
    numbering(ctx, "application_form", "FORM", form_no.issued)
    numbering(ctx, "admission_receipt", "AR", receipt.issued)
    ctx.count("applications", len(rows))
    ctx.count("enrolled", sum(1 for a in apps if a["outcome"] == "enrolled"))
    ctx.count("open 2027-28", sum(1 for a in apps if a["outcome"] == "open"))
    ctx.count("admission receipts", len(pay_rows))


def _prospect(key: str, intake: str, on: date, rng, outcome: str) -> dict:
    gender = "male" if rng.random() < 0.5 else "female"
    first = rng.choice(BOYS if gender == "male" else GIRLS)
    last = rng.choice(SURNAMES)
    loc, pin = rng.choice(P.LOCALITIES)
    return {"key": key, "intake": intake, "name": f"{first} {last}", "class": rng.choice(CLASS_WANT),
            "parent": f"{rng.choice(P.MEN)} {last}", "phone": P.mobile(rng),
            "email": f"{first.lower()}.{last.lower()}.parent{rng.randint(10, 99)}@example.com", "student": None,
            "outcome": outcome, "direct": False, "joined": None, "rng": rng, "on": on,
            "address": {"locality": loc, "city": "Bengaluru", "pincode": pin}}


def _enquiry_date(a: dict) -> date:
    if a["outcome"] != "enrolled":
        return a["on"]
    if a["direct"]:
        return a["joined"]
    return max(GO_LIVE, a["joined"] - timedelta(days=a["rng"].randint(18, 70)))


def _row(ctx: Ctx, a: dict, camps: list, desk: list[str], form_no: Series) -> tuple:
    rng, created = a["rng"], a["created"]
    extra: dict = {"address": a["address"]}
    live = [c for c in camps if c[2] <= created <= c[3]]
    if a["direct"]:
        source = "walk_in"
    else:
        x = rng.random()
        if live and x < 0.45:
            c = rng.choice(live)
            source = c[1] if c[1] in ("newspaper", "social_media", "hoarding", "open_house", "referral", "website") \
                else "campaign"
            extra["lead"] = {"campaign_id": c[0]}
        else:
            source = rng.choice(["website", "website", "walk_in", "walk_in", "referral", "sibling", "other"])
    lead = extra.setdefault("lead", {})
    lead.update(assigned_to=rng.choice(desk), contact_mode=rng.choice(["call", "call", "whatsapp", "email", "any"]))
    stage, follow, fee_status, doc_status, missing, notes = "enquiry", {}, "not_started", "pending", 0, None
    payments = []
    # How far the family got: enrolled, lost somewhere, or still in the pipeline.
    reach = {"enquiry": 0, "application": 1, "interview": 2, "offer": 3, "enrolled": 4}
    if a["outcome"] == "enrolled":
        stage = "enrolled"
    elif a["outcome"] == "lost":
        stage = rng.choices(["enquiry", "application", "interview", "offer"], [45, 25, 15, 15])[0]
    else:
        stage = rng.choices(["enquiry", "application", "interview", "offer"], [55, 22, 13, 10])[0]
    r = reach[stage]
    t = created
    if r >= 1 and not a["direct"]:
        sold = t + timedelta(days=rng.randint(2, 12))
        extra["form"] = {"number": form_no.next(sold), "sold_on": sold.isoformat(),
                         "returned_on": (sold + timedelta(days=rng.randint(3, 15))).isoformat()}
        payments.append({"kind": "form", "amount": FORM_FEE, "on": sold, "method": rng.choice(["cash", "upi", "upi"])})
        t = sold + timedelta(days=15)
    if r >= 3 or a["outcome"] == "enrolled":
        offered = t + timedelta(days=rng.randint(3, 14)) if not a["direct"] else created
        if a["outcome"] == "enrolled":
            offered = min(offered, a["joined"])
        paid_reg = a["outcome"] == "enrolled" or rng.random() < (0.7 if a["outcome"] == "open" else 0.5)
        paid_reg = paid_reg and offered <= ctx.today
        if paid_reg:
            payments.append({"kind": "registration", "amount": REG_FEE, "on": offered,
                             "method": rng.choice(["upi", "card", "bank", "cash"]),
                             "ref": f"UPI{rng.randint(10**11, 10**12 - 1)}"})
            fee_status = "registration_paid"
        cls = a["class"]
        if a["outcome"] == "enrolled":
            payments.append({"kind": "seat", "amount": SEAT_FEE, "on": a["joined"],
                             "method": rng.choice(["bank", "cheque", "upi", "card"]),
                             "notes": "Adjusted against the first term's tuition"})
            extra["seat"] = {"status": "confirmed", "reserved_on": offered.isoformat(),
                             "confirmed_on": a["joined"].isoformat(), "class": cls}
            fee_status = "admission_paid"
        elif not paid_reg:
            pass                                  # offered, but no registration fee yet: no seat held
        elif a["outcome"] == "open":
            extra["seat"] = {"status": "reserved", "reserved_on": offered.isoformat(), "class": cls}
        else:
            extra["seat"] = {"status": "released", "reserved_on": offered.isoformat(),
                             "released_on": (offered + timedelta(days=rng.randint(7, 30))).isoformat(), "class": cls}
    if a["outcome"] == "enrolled":
        doc_status, missing = "complete", 0
        follow = {"status": "contacted", "next_action": None, "next_action_on": None}
        if a["direct"]:
            notes = "Direct admission (Start Admission form)"
    elif a["outcome"] == "lost":
        doc_status = "missing" if r >= 1 and rng.random() < 0.4 else "pending"
        missing = rng.randint(1, 3) if doc_status == "missing" else 0
        follow = {"status": "not_interested", "next_action": None, "next_action_on": None}
        notes = rng.choice(LOST_REASONS)
    else:
        if r == 0:
            status = rng.choice(["new", "contacted", "follow_up", "follow_up"])
        else:
            status = "follow_up" if rng.random() < 0.6 else "contacted"
        nxt = None
        if status == "follow_up":
            nxt = ctx.today + timedelta(days=rng.randint(1, 12))
        action = {0: "Call back about a campus visit", 1: "Collect the filled application form",
                  2: "Interaction with the coordinator", 3: "Seat confirmation fee due"}[r]
        follow = {"status": status, "next_action": action if status != "new" else None,
                  "next_action_on": nxt.isoformat() if nxt else None}
        if r >= 1:
            doc_status = rng.choice(["pending", "pending", "complete", "missing"])
            missing = rng.randint(1, 2) if doc_status == "missing" else 0
    extra["follow"] = follow
    # One duplicated form receipt, cancelled at the counter.
    if a["key"].endswith(":7") and payments and payments[0]["kind"] == "form":
        payments.append({**payments[0], "kind": "other", "status": "cancelled", "notes": "Duplicate entry",
                         "cancelled_reason": "Entered twice at the counter; the first receipt stands"})
    a["payments"] = [p for p in payments if p["on"] <= ctx.today]
    last = max([created] + [p["on"] for p in a["payments"]] + ([a["joined"]] if a["joined"] else []))
    return (sid("application", a["key"]), a["no"], a["intake"], a["name"], a["class"], a["parent"], a["phone"],
            a["email"], source, stage, doc_status, missing, fee_status, notes, a["student"], extra,
            ctx.at(created, 10, rng.randint(0, 59)), ctx.at(min(last, ctx.today), 16))
