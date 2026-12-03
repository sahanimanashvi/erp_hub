"""Fees since April 2024: the fee setup each session, every bill, and how each
family paid it.

What a Bengaluru CBSE school's fee office holds after two and a half years:

* **Setup per session** (Setup > Fee Structure): components, a structure per
  class per session with a ~9% rise each April, tuition in two terms (CUSTOM,
  installments "Term 1" due 15 July and "Term 2" due 15 November) with a late
  fee after a grace period, annual charges, examination and lab fees, a one-time
  admission fee and a refundable caution deposit for new joiners.
* **Bills per enrollment**: annual charges (issued late March, due 30 April),
  Term 1 (issued 15 June) and Term 2 (issued 1 October) tuition, transport per
  term for bus users, hostel per month for boarders, and an admission bill for a
  child who joined after the records moved here. Titles, period labels and lines
  follow the generator's conventions (fee_config.py:1064-1102) so a later
  "Generate invoices" run sees them as already billed; hostel bills are exactly
  fee_hostel.py's. A child who left is billed only for what was issued before
  they went.
* **Payments**: each family pays the same way year after year - most early or on
  time, some late (with the late fee the structure sets), a few in parts, and a
  handful still owe last session's Term 2 today. UPI and online lead; cash,
  cheques (one bounced, with a bounce charge), NEFT and card follow.
* **Concessions** (sibling, EWS, merit, sports), **refunds** of caution deposits
  to children who left, **fee submissions** from parents, and the settings and
  numbering a live office has.

Seed-owned rows: invoices INV-<period>-<kind>-<admission no>, receipts
RCP-<period>-<kind>-<admission no>[-n], refunds RFD-..., and the cheques,
concessions and submissions on those. The current session keeps demo_school's
old keys (INV-2026-T1-ADM-..., RCP-2026-T1-ADM-..., fee_items "Term 1 Tuition -
<Stage>") so an existing database is brought up to date rather than doubled.

Unpaid bills are stored ``pending`` whatever their due date: the summary counts
miss ``overdue`` (fees.py:519-527) and every screen derives overdue from the due
date itself.
"""
from __future__ import annotations

import calendar
from datetime import date, timedelta

import school_calendar as cal
from ctx import Ctx, Jsonb, months

GO_LIVE = date(2024, 3, 22)

# ── the fee card ─────────────────────────────────────────────────────────────
STAGE_LABEL = {"pre_primary": "Pre-Primary", "primary": "Primary", "middle": "Middle",
               "secondary": "Secondary", "senior": "Senior Secondary"}
# 2026-27 rates; earlier sessions are these less ~9% a year (rate()).
TERM_TUITION = {"pre_primary": 30000, "primary": 38000, "middle": 44000, "secondary": 50000, "senior": 57000}
ANNUAL = {"pre_primary": 12000, "primary": 14000, "middle": 15000, "secondary": 16000, "senior": 18000}
EXAM_FEE = {"primary": 1500, "middle": 2000, "secondary": 2500, "senior": 3000}
LAB_FEE = {"middle": 2500, "secondary": 4000, "senior": 6000}
ADMISSION_FEE = {"pre_primary": 30000}
ADMISSION_DEFAULT = 35000
CAUTION = 15000
HIKE = {2026: 1.0, 2025: 1 / 1.09, 2024: 1 / (1.09 * 1.08)}
LATE = {"type": "per_day", "value": 50, "grace": 10, "cap": 2000}
TRANSPORT_MONTHS = 5                       # per term: Apr + Jun-Sep, Oct-Feb

COMPONENTS = [  # code, name, category, refundable, order
    ("TUITION", "Tuition Fee", "tuition", False, 1),
    ("ANNUAL", "Annual Charges", "annual", False, 2),
    ("EXAM", "Examination Fee", "exam", False, 3),
    ("LAB", "Computer & Laboratory Fee", "lab", False, 4),
    ("ADMISSION", "Admission Fee", "admission", False, 5),
    ("CAUTION", "Caution Deposit (Refundable)", "deposit", True, 6),
    ("TRANSPORT", "Transport Fee", "transport", False, 7),
    ("HOSTEL", "Hostel Fee", "hostel", False, 8),
]

CONCESSIONS = [  # code, name, kind, percent, needs approval, notes
    ("SIBLING10", "Sibling Concession (10%)", "sibling", 10, False, "For the second and later child of a family studying here."),
    ("EWS50", "EWS Fee Waiver (50%)", "waiver", 50, True, "Economically weaker section, on an income certificate."),
    ("MERIT25", "Merit Scholarship (25%)", "scholarship", 25, True, "Topper of the class in the previous annual examination."),
    ("SPORTS15", "Sports Scholarship (15%)", "scholarship", 15, True, "State or national level representation."),
    ("STAFFWARD50", "Staff Ward Concession (50%)", "staff_ward", 50, True, "Children of permanent staff."),
]

METHODS = [("upi", 38), ("online", 27), ("cash", 14), ("cheque", 9), ("bank", 8), ("card", 4)]
BANKS = [("HDFC Bank", "Whitefield"), ("State Bank of India", "ITPL"), ("ICICI Bank", "Marathahalli"),
         ("Canara Bank", "KR Puram"), ("Axis Bank", "Brookefield"), ("Kotak Mahindra Bank", "Hoodi")]
COUNTER = ["Harsh Nair", "Ishaan Mehta"]   # the two accountants on the staff roll
DEPOSIT_ACCOUNT = "HDFC Bank - Current A/c"

OWN_INV = r"^INV-[0-9]{4,6}-(T1|T2|AN|AD|TR1|TR2|HS|BC)-ADM-"
OWN_RCP = r"^RCP-[0-9]{4,6}-(T1|T2|AN|AD|TR1|TR2|HS|BC)-ADM-"


def stage_of(level: int) -> str:
    return ("pre_primary" if level < 1 else "primary" if level <= 5 else "middle" if level <= 8
            else "secondary" if level <= 10 else "senior")


def rate(amount: int, year: int) -> int:
    return int(round(amount * HIKE[year] / 100.0)) * 100


def late_fee(outstanding: int, due: date, on: date) -> int:
    days = (on - due).days - LATE["grace"]
    if outstanding <= 0 or days <= 0:
        return 0
    return min(LATE["value"] * days, LATE["cap"], outstanding)


# ── setup ────────────────────────────────────────────────────────────────────
def setup(ctx: Ctx) -> dict:
    cur = ctx.cur
    comp = {}
    for code, name, cat, refundable, order in COMPONENTS:
        comp[code] = ctx.one("""
            INSERT INTO fee_components (school_id, code, name, category, refundable, taxable, tax_rate,
                                        display_order, is_active, created_by, created_at)
            VALUES (%s,%s,%s,%s,%s,false,0,%s,true,%s,%s)
            ON CONFLICT (school_id, code) DO UPDATE
              SET name=EXCLUDED.name, category=EXCLUDED.category, refundable=EXCLUDED.refundable,
                  display_order=EXCLUDED.display_order
            RETURNING id""", (ctx.school, code, name, cat, refundable, order, ctx.principal, ctx.at(GO_LIVE, 12)))

    classes = ctx.dicts("""SELECT c.id, c.name, c.level, c.academic_year_id AS year_id, y.name AS year
                             FROM classes c JOIN academic_years y ON y.id=c.academic_year_id
                            WHERE c.school_id=%s AND c.name NOT LIKE 'QA%%'""", (ctx.school,))
    struct: dict[tuple, object] = {}
    for yr in ctx.years:
        made = ctx.at(max(GO_LIVE, date(yr.y, 3, 5)), 11)
        terms = term_dates(yr)
        for c in (c for c in classes if c["year_id"] == yr.id):
            stage = stage_of(c["level"])
            lines = [("TUITION", "CUSTOM", rate(TERM_TUITION[stage], yr.y), None),
                     ("ANNUAL", "YEARLY", rate(ANNUAL[stage], yr.y), 30)]
            if stage in EXAM_FEE:
                lines.append(("EXAM", "YEARLY", rate(EXAM_FEE[stage], yr.y), 30))
            if stage in LAB_FEE:
                lines.append(("LAB", "YEARLY", rate(LAB_FEE[stage], yr.y), 30))
            adm = rate(ADMISSION_FEE.get(stage, ADMISSION_DEFAULT), yr.y)
            lines += [("ADMISSION", "ONE_TIME", adm, None), ("CAUTION", "ONE_TIME", CAUTION, None)]
            for code, freq, amount, due_day in lines:
                tuition = code == "TUITION"
                sid = ctx.upsert_by("fee_structures", {
                    "school_id": ctx.school, "component_id": comp[code], "academic_year_id": yr.id,
                    "class_id": c["id"], "section_id": None, "student_category": None}, {
                    "frequency": freq, "amount": amount, "due_day": due_day,
                    "effective_from": yr.start, "effective_to": yr.end,
                    "late_fee_type": LATE["type"] if tuition else "none",
                    "late_fee_value": LATE["value"] if tuition else 0,
                    "late_fee_cap": LATE["cap"] if tuition else 0, "grace_days": LATE["grace"] if tuition else 0,
                    "is_active": True, "created_by": ctx.principal, "created_at": made,
                    "notes": f"{c['name']} {yr.name}"})
                struct[(yr.name, c["id"], code)] = sid
                if tuition:
                    for seq, (label, issued, due) in enumerate(terms, start=1):
                        cur.execute("""
                            INSERT INTO fee_structure_installments (school_id, structure_id, seq, label, amount, due_date, created_at)
                            VALUES (%s,%s,%s,%s,%s,%s,%s)
                            ON CONFLICT (structure_id, seq) DO UPDATE
                              SET label=EXCLUDED.label, amount=EXCLUDED.amount, due_date=EXCLUDED.due_date""",
                            (ctx.school, sid, seq, label, amount, due, made))
            ctx.count("fee structures", len(lines))

    # The flat catalogue the current session's tuition bills were first raised from.
    items = {}
    cur_terms = term_dates(ctx.current)
    for term, (label, _issued, due) in enumerate(cur_terms, start=1):
        for stage, amount in TERM_TUITION.items():
            name = f"Term {term} Tuition — {STAGE_LABEL[stage]}"
            items[(term, stage)] = ctx.upsert_by("fee_items", {"school_id": ctx.school, "name": name}, {
                "description": f"{label} tuition for {STAGE_LABEL[stage]} ({ctx.current.name})",
                "amount": amount, "due_date": due, "is_active": True,
                "created_at": ctx.at(date(ctx.current.y, 3, 5), 11)})

    conc = {}
    for code, name, kind, pct, approval, notes in CONCESSIONS:
        conc[code] = ctx.one("""
            INSERT INTO fee_concessions (school_id, code, name, kind, value_type, value, max_amount, component_id,
                                         needs_approval, is_active, notes, created_by, created_at)
            VALUES (%s,%s,%s,%s,'percent',%s,0,%s,%s,true,%s,%s,%s)
            ON CONFLICT (school_id, code) DO UPDATE
              SET name=EXCLUDED.name, kind=EXCLUDED.kind, value=EXCLUDED.value, component_id=EXCLUDED.component_id,
                  needs_approval=EXCLUDED.needs_approval, notes=EXCLUDED.notes
            RETURNING id""", (ctx.school, code, name, kind, pct, comp["TUITION"], approval, notes, ctx.principal,
                              ctx.at(GO_LIVE, 12)))

    ctx.setting("upi_settings", {"vpa": "greenvalleyschool@hdfcbank", "payee_name": "Green Valley School"})
    # School fees are exempt from GST; the office keeps it switched off.
    ctx.setting("gst_settings", {"enabled": False})
    # Live numbers never meet seeded ones: they print INV-2026-00001 (numbering.py
    # defaults), the seed's carry a kind and an admission number. A rule a person
    # already set is left as it is.
    for doc, prefix in (("invoice", "INV"), ("receipt", "REC"), ("refund", "RFD")):
        cur.execute("""
            INSERT INTO numbering_rules (school_id, doc_type, prefix, separator, include_year, padding, next_seq,
                                         reset_rule, period_key, active, updated_by)
            VALUES (%s,%s,%s,'-',true,5,1,'yearly',%s,true,%s)
            ON CONFLICT (school_id, doc_type) DO NOTHING""", (ctx.school, doc, prefix, str(ctx.today.year), ctx.principal))
    return {"comp": comp, "struct": struct, "items": items, "conc": conc}


def term_dates(yr) -> list[tuple[str, date, date]]:
    """(label, issued on, due) of the two tuition terms of a session."""
    return [("Term 1", date(yr.y, 6, 15), date(yr.y, 7, 15)), ("Term 2", date(yr.y, 10, 1), date(yr.y, 11, 15))]


# ── who is billed, and how each family pays ─────────────────────────────────
def roster(ctx: Ctx) -> list[dict]:
    return ctx.dicts("""
        SELECT e.id AS enrollment_id, e.student_id, e.academic_year_id AS year_id, y.name AS year,
               e.class_id, c.name AS class, c.level, e.section_id, e.enrolled_on, e.left_on, e.status,
               e.uses_transport, e.uses_hostel, s.admission_no AS adm,
               trim(s.first_name || ' ' || coalesce(s.last_name,'')) AS name, s.user_id,
               s.orig_admission_date AS orig, s.profile->>'category' AS category,
               s.profile->>'transportRoute' AS route_name, s.profile->>'transportStop' AS stop_name,
               s.date_of_birth AS dob, s.profile->>'address' AS address
          FROM student_enrollments e JOIN academic_years y ON y.id=e.academic_year_id
          JOIN classes c ON c.id=e.class_id JOIN students s ON s.id=e.student_id
         WHERE e.school_id=%s AND c.name NOT LIKE 'QA%%' AND s.admission_no LIKE 'ADM-%%'
           AND e.status <> 'cancelled'
         ORDER BY y.start_date, s.admission_no""", (ctx.school,))


def families(ctx: Ctx) -> tuple[dict, dict]:
    """(student -> family key, student -> who the bill is addressed to).

    Siblings share guardian rows (s02_students), so the father's row, or failing
    that the first guardian's, is the family. The bill goes where _bill_to
    (fees.py:50-77) sends it: the primary guardian's login, else the first one's."""
    fam, bill_to = {}, {}
    for sid, gid, email, user_id in ctx.all("""
            SELECT sg.student_id, g.id, g.email, g.user_id FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id
             WHERE sg.school_id=%s ORDER BY sg.student_id, sg.is_primary DESC, g.created_at""", (ctx.school,)):
        if sid not in fam or (email or "").startswith("father."):
            fam[sid] = gid
        if user_id and sid not in bill_to:
            bill_to[sid] = user_id
    return fam, bill_to


def habit(ctx: Ctx, family) -> dict:
    r = ctx.rng(f"fees:habit:{family}")
    x = r.random()
    kind = "prompt" if x < 0.55 else "ontime" if x < 0.80 else "late" if x < 0.93 else "irregular"
    total = sum(w for _, w in METHODS)
    pick, acc = r.uniform(0, total), 0
    method = METHODS[-1][0]
    for m, w in METHODS:
        acc += w
        if pick <= acc:
            method = m
            break
    if kind in ("late", "irregular") and r.random() < 0.5:
        method = "cash"
    bank = BANKS[r.randrange(len(BANKS))]
    return {"kind": kind, "method": method, "bank": bank}


# ── the bills ────────────────────────────────────────────────────────────────
def run(ctx: Ctx) -> None:
    cfg = setup(ctx)
    rows = roster(ctx)
    fam, bill_to = families(ctx)
    for e in rows:                      # _bill_to's next choice: the child's own login
        if e["user_id"] and e["student_id"] not in bill_to:
            bill_to[e["student_id"]] = e["user_id"]
    transport = _transport(ctx)
    hostel = _hostel(ctx)
    conc = _concessions(ctx, rows, fam, cfg)
    seats, seat_paid_on = {}, {}       # the seat fee a joiner paid at the admissions desk
    for sid, amount, receipt, on in ctx.all("""
            SELECT a.enrolled_student_id, p.amount, p.receipt_no, p.paid_on FROM admission_payments p
              JOIN admission_applications a ON a.id=p.application_id
             WHERE p.school_id=%s AND p.kind='seat' AND p.status <> 'cancelled'
               AND a.enrolled_student_id IS NOT NULL ORDER BY p.paid_on""", (ctx.school,)):
        seats[sid], seat_paid_on[sid] = (amount, receipt), on

    bills: list[dict] = []
    for e in rows:
        bills += _bills_for(ctx, e, cfg, transport, hostel, conc, seats, seat_paid_on)
    staying = {e["student_id"] for e in rows if e["year"] == ctx.current.name and e["status"] == "active"}
    _pay(ctx, bills, fam, staying)
    _bounces(ctx, bills, fam)
    _write(ctx, bills, bill_to, cfg)
    _refunds(ctx, rows)
    _submissions(ctx)
    _reconcile(ctx)


def _transport(ctx: Ctx) -> dict:
    """student -> (route name, stop, monthly fare by session name) for bus users."""
    routes = {r["id"]: r for r in ctx.dicts("SELECT id, name, fare FROM transport_routes WHERE school_id=%s",
                                             (ctx.school,))}
    by_name = {r["name"].lower(): r for r in routes.values()}
    stop_fee = {}
    for (d,) in ctx.all("SELECT data FROM module_records WHERE school_id=%s AND module='fee-transport-fee'",
                        (ctx.school,)):
        if d.get("enabled") is False:
            continue
        try:
            amt = int(float(d.get("amount") or 0))
        except (TypeError, ValueError):
            continue
        key = (str(d.get("routeId") or ""), str(d.get("route") or "").lower(), str(d.get("stoppage") or "").lower())
        stop_fee[(key, str(d.get("session") or ""))] = amt
    assigned = {sid: (routes.get(rid), stop) for sid, rid, stop in ctx.all(
        "SELECT student_id, route_id, stop_name FROM transport_assignments WHERE school_id=%s", (ctx.school,))}
    # transport_assignments holds today's riders only. A child who rode in an
    # earlier session rode where s15_operations seated them, which does not
    # change from year to year: a stop of their locality's route (BOARDS, the
    # stop drawn by ctx.rng("stop:<id>")), the demo family's on DEMO_ROUTE.
    boards = {}
    try:
        import s15_operations as ops
        import s15_transport_data as td
        boards = {"BOARDS": td.BOARDS, "ROUTES": td.ROUTES, "demo": (td.DEMO_ROUTE, td.DEMO_STOP),
                  "demo_kids": ops._demo_kid_ids(ctx)}
    except ImportError:              # no operations step: bill only today's riders
        pass
    return {"routes": routes, "by_name": by_name, "stop_fee": stop_fee, "assigned": assigned, "boards": boards}


def _route_of(ctx: Ctx, t: dict, e: dict, current: bool):
    """(route row, stop) a child rode that session, or (None, None)."""
    if current and e["student_id"] in t["assigned"]:
        return t["assigned"][e["student_id"]]
    b = t["boards"]
    if not b:
        if current and e["route_name"]:
            return t["by_name"].get(e["route_name"].lower()), e["stop_name"]
        return None, None
    if e["student_id"] in b["demo_kids"]:
        ri, stop = b["demo"]
    else:
        parts = (e["address"] or "").split(", ")
        ri, stops, _p = b["BOARDS"].get(parts[-2] if len(parts) >= 2 else "Whitefield", (2, ["ITPL Main Gate"], 0.15))
        stop = ctx.rng(f"stop:{e['student_id']}").choice(stops)
    return t["by_name"].get(b["ROUTES"][ri][0].lower()), stop


def _fare(t: dict, route: dict, stop: str | None, session: str, year: int) -> int:
    """The monthly fee transport.py would charge: the stop's on Manage Transport Fee for
    the session, else the route's fare (less the rises since, for an earlier session)."""
    key = (str(route["id"]), route["name"].lower(), (stop or "").lower())
    for k in (key, ("", key[1], key[2])):
        if (k, session) in t["stop_fee"]:
            return t["stop_fee"][(k, session)]
    return int(round((route["fare"] or 0) * HIKE.get(year, 1.0) / 50.0)) * 50


def _hostel(ctx: Ctx) -> dict:
    out: dict = {}
    for r in ctx.dicts("""SELECT a.student_id, a.from_date, a.to_date, a.monthly_fee, a.room_fee, a.mess_fee, a.meal_plan,
                                 a.bed_no, r.block, r.room_no
                            FROM hostel_allocations a JOIN hostel_rooms r ON r.id=a.room_id
                           WHERE a.school_id=%s ORDER BY a.from_date""", (ctx.school,)):
        out.setdefault(r["student_id"], []).append(r)
    return out


def _concessions(ctx: Ctx, rows: list[dict], fam: dict, cfg: dict) -> dict:
    """(student, session) -> (concession code, percent). One per child a session, the best."""
    cur = ctx.cur
    pct = {c[0]: c[3] for c in CONCESSIONS}
    by_year: dict[str, list[dict]] = {}
    for e in rows:
        by_year.setdefault(e["year"], []).append(e)
    granted: dict[tuple, tuple[str, int, str]] = {}
    for yname, es in by_year.items():
        yr = ctx.year(yname)
        # Siblings: every child of a family but the eldest enrolled that session.
        families: dict = {}
        for e in es:
            families.setdefault(fam.get(e["student_id"]), []).append(e)
        for key, kids in families.items():
            if key is None or len(kids) < 2:
                continue
            for e in sorted(kids, key=lambda k: k["dob"] or date(2000, 1, 1))[1:]:
                granted[(e["student_id"], yname)] = ("SIBLING10", pct["SIBLING10"], "Elder sibling studying in the school")
        for e in es:
            if e["category"] == "EWS":
                granted[(e["student_id"], yname)] = ("EWS50", pct["EWS50"], "Income certificate verified")
        # Merit: the topper of each Class 6-12 last session, by marks if there are any.
        prev = next((y for y in ctx.years if y.end < yr.start and (yr.start - y.end).days < 5), None)
        for level in range(6, 13):
            pupils = [e for e in es if e["level"] == level]
            if not pupils:
                continue
            best = None
            if prev is not None:
                best = ctx.one("""
                    SELECT m.student_id FROM exam_marks m JOIN exam_papers p ON p.id=m.paper_id
                      JOIN erp_exams x ON x.id=p.exam_id
                     WHERE x.school_id=%s AND x.academic_year_id=%s AND x.result_status='published'
                       AND m.student_id = ANY(%s) AND m.marks_obtained IS NOT NULL
                     GROUP BY m.student_id ORDER BY avg(m.marks_obtained / nullif(p.max_marks,0)) DESC LIMIT 1""",
                    (ctx.school, prev.id, [p["student_id"] for p in pupils]))
            if best is None:
                r = ctx.rng(f"fees:merit:{yname}:{level}")
                best = sorted(pupils, key=lambda p: p["adm"])[r.randrange(len(pupils))]["student_id"]
            if (best, yname) not in granted or granted[(best, yname)][1] < pct["MERIT25"]:
                granted[(best, yname)] = ("MERIT25", pct["MERIT25"],
                                          f"Topped the class in the {prev.name if prev else 'previous'} annual examination")
        r = ctx.rng(f"fees:sports:{yname}")
        seniors = sorted([e for e in es if e["level"] >= 8], key=lambda e: e["adm"])
        for e in r.sample(seniors, min(3, len(seniors))):
            if (e["student_id"], yname) not in granted:
                granted[(e["student_id"], yname)] = ("SPORTS15", pct["SPORTS15"],
                                                     r.choice(["State-level athletics (400 m)", "District cricket squad",
                                                               "State junior chess championship", "National level skating"]))
        for (sid, yn), (code, _p, reason) in granted.items():
            if yn != yname:
                continue
            approved_on = max(yr.start - timedelta(days=12), GO_LIVE)
            cur.execute("""
                INSERT INTO student_concessions (school_id, student_id, concession_id, academic_year_id, status,
                                                 approved_by, approved_on, reason, created_by, created_at)
                VALUES (%s,%s,%s,%s,'approved',%s,%s,%s,%s,%s)
                ON CONFLICT (school_id, student_id, concession_id, academic_year_id) DO UPDATE
                  SET status='approved', approved_on=EXCLUDED.approved_on, reason=EXCLUDED.reason,
                      created_at=EXCLUDED.created_at""",
                (ctx.school, sid, cfg["conc"][code], yr.id, ctx.principal, approved_on, reason, ctx.principal,
                 ctx.at(max(approved_on - timedelta(days=6), GO_LIVE), 12)))
            ctx.count("concessions approved")
    # This session: two requests still with the office, and one turned down.
    yr = ctx.current
    r = ctx.rng("fees:conc-pending")
    open_kids = sorted([e for e in by_year.get(yr.name, []) if (e["student_id"], yr.name) not in granted
                        and e["status"] == "active"], key=lambda e: e["adm"])
    for e, (code, status, reason) in zip(r.sample(open_kids, 3), [
            ("SPORTS15", "pending", "Selected for the state under-14 football team (letter attached)"),
            ("EWS50", "pending", "Father lost his job in August; income certificate applied for"),
            ("MERIT25", "rejected", "Asked for on Class 8 marks; the scholarship goes by the annual examination")]):
        cur.execute("""
            INSERT INTO student_concessions (school_id, student_id, concession_id, academic_year_id, status,
                                             approved_by, approved_on, reason, created_by, created_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT (school_id, student_id, concession_id, academic_year_id) DO UPDATE
              SET status=EXCLUDED.status, reason=EXCLUDED.reason, created_at=EXCLUDED.created_at""",
            (ctx.school, e["student_id"], cfg["conc"][code], yr.id, status,
             ctx.principal if status == "rejected" else None, ctx.today - timedelta(days=9) if status == "rejected" else None,
             reason, ctx.principal, ctx.at(ctx.today - timedelta(days=r.randint(10, 30)), 12)))
    return granted


def _end_of(e: dict, yr) -> date:
    """The last day a child was on the roll that session."""
    if e["status"] in ("transferred", "withdrawn", "completed") and e["left_on"]:
        return e["left_on"]
    return yr.end


def _bills_for(ctx: Ctx, e: dict, cfg: dict, t: dict, hostel: dict, conc: dict, seats: dict,
               seat_paid_on: dict) -> list[dict]:
    yr = ctx.year(e["year"])
    stage = stage_of(e["level"])
    start = e["enrolled_on"] or yr.start
    end = _end_of(e, yr)
    adm, y = e["adm"], yr.y
    out: list[dict] = []
    struct = lambda code: cfg["struct"].get((yr.name, e["class_id"], code))  # noqa: E731
    comp = cfg["comp"]
    base = {"student_id": e["student_id"], "student_name": e["name"], "year_id": yr.id, "year": yr.name,
            "class_id": e["class_id"], "section_id": e["section_id"], "enrollment_id": e["enrollment_id"],
            "adm": adm, "y": y, "end": end}

    def bill(kind: str, no: str, title: str, period: str, issued: date, due: date, lines: list[dict], **kw):
        if issued > ctx.today or issued > end:
            return
        out.append({**base, "kind": kind, "no": no, "title": title, "period": period, "issued": issued,
                    "due": due, "lines": lines, **kw})

    # A child who joined after the records came over has an admission bill.
    joined_here = e["orig"] and e["orig"] >= GO_LIVE and yr.start - timedelta(days=75) <= e["orig"] <= yr.end
    if joined_here and ctx.one("""SELECT count(*) FROM student_enrollments WHERE student_id=%s
                                      AND enrolled_on < %s""", (e["student_id"], start)) == 0:
        issued = max(e["orig"], GO_LIVE)
        fee = rate(ADMISSION_FEE.get(stage, ADMISSION_DEFAULT), y)
        desc = f"Admission Fee — {e['class']}"
        seat_paid = seats.get(e["student_id"])
        if seat_paid:                                # paid at the admissions desk (s20_admissions)
            amount, receipt = seat_paid
            fee -= int(amount)
            desc += f" (balance; ₹{int(amount):,} paid at seat confirmation, receipt {receipt})"
            issued = max(issued, seat_paid_on.get(e["student_id"], issued))
        bill("AD", f"INV-{y}-AD-{adm}", "Admission Fee & Caution Deposit", "Admission", issued, issued + timedelta(days=7), [
            {"component": comp["ADMISSION"], "structure": struct("ADMISSION"), "desc": desc, "unit": fee},
            {"component": comp["CAUTION"], "structure": struct("CAUTION"),
             "desc": "Caution Deposit (refundable on leaving)", "unit": CAUTION}])

    # Annual charges: raised before the session for the children going up, on joining for a new one.
    issued = date(y, 3, 25)
    if start > date(y, 4, 15):                       # joined during the session
        issued = start
    lines = [{"component": comp["ANNUAL"], "structure": struct("ANNUAL"), "desc": f"Annual Charges {yr.name}",
              "unit": rate(ANNUAL[stage], y)}]
    if stage in EXAM_FEE:
        lines.append({"component": comp["EXAM"], "structure": struct("EXAM"), "desc": "Examination Fee",
                      "unit": rate(EXAM_FEE[stage], y)})
    if stage in LAB_FEE:
        lines.append({"component": comp["LAB"], "structure": struct("LAB"), "desc": "Computer & Laboratory Fee",
                      "unit": rate(LAB_FEE[stage], y)})
    due = date(y, 4, 30) if issued <= date(y, 4, 15) else issued + timedelta(days=15)
    bill("AN", f"INV-{y}-AN-{adm}", f"Annual Charges {yr.name}", "Full session", issued, due, lines)

    # Tuition, two terms; the concession comes off the tuition line.
    code, pct, _reason = conc.get((e["student_id"], yr.name), (None, 0, None))
    cname = next((c[1] for c in CONCESSIONS if c[0] == code), None)
    term_start = {1: yr.start, 2: date(y, 10, 1)}
    for term, (label, t_issued, t_due) in enumerate(term_dates(yr), start=1):
        term_end = date(y, 9, 30) if term == 1 else yr.end
        if start > term_end or end < term_start[term]:
            continue
        iss, du = t_issued, t_due
        if start > t_issued:                           # joined after the term's bills went out
            iss, du = start, start + timedelta(days=15)
        gross = rate(TERM_TUITION[stage], y)
        disc = int(round(gross * pct / 100.0))
        bill(f"T{term}", f"INV-{y}-T{term}-{adm}", f"{label} Tuition — {STAGE_LABEL[stage]}", label, iss, du, [
            {"component": comp["TUITION"], "structure": struct("TUITION"), "desc": f"Tuition Fee — {label}",
             "unit": gross, "discount": disc, "concessions": [cname] if cname else []}],
            fee_item=cfg["items"].get((term, stage)) if yr.is_current else None, late=True)

        # Transport for the term, for a child on the bus.
        route, stop = _route_of(ctx, t, e, yr.is_current) if e["uses_transport"] else (None, None)
        if route is not None:
            fare = _fare(t, route, stop, yr.name, y)
            if fare > 0:
                stop_txt = f" (stop: {stop})" if stop else ""
                bill(f"TR{term}", f"INV-{y}-TR{term}-{adm}",
                     f"Transport fee: Route {route['name']}{stop_txt} - {label}", f"Transport {label}", iss, du, [
                         {"component": comp["TRANSPORT"], "structure": None,
                          "desc": f"Transport — Route {route['name']}{stop_txt}, {label} ({TRANSPORT_MONTHS} months × ₹{fare:,})",
                          "unit": fare * TRANSPORT_MONTHS}])

    # Hostel, month by month, as fee_hostel.py raises it.
    for stay in hostel.get(e["student_id"], []):
        for m in months(max(stay["from_date"], yr.start), min(stay["to_date"] or yr.end, end, yr.end)):
            days = calendar.monthrange(m.year, m.month)[1]
            first, last = m, date(m.year, m.month, days)
            s0 = max(stay["from_date"], first)
            s1 = min((stay["to_date"] - timedelta(days=1)) if stay["to_date"] else last, last)
            n = (s1 - s0).days + 1
            if n <= 0 or first > ctx.today:
                continue
            share = n / days
            room = float(stay["room_fee"] or 0) * share
            mess = float(stay["mess_fee"] or 0) * share
            whole = float(stay["monthly_fee"] or 0) * share
            label = f"{calendar.month_name[m.month]} {m.year}"
            where = f"{stay['block']} {stay['room_no']} / bed {stay['bed_no']}"
            lines = ([{"component": comp["HOSTEL"], "structure": None,
                       "desc": f"Room charge - {where} ({n} of {days} days)", "unit": int(round(room))},
                      {"component": comp["HOSTEL"], "structure": None,
                       "desc": f"Mess charge - {stay['meal_plan'] or 'mess'} ({n} of {days} days)", "unit": int(round(mess))}]
                     if stay["room_fee"] is not None or stay["mess_fee"] is not None else
                     [{"component": comp["HOSTEL"], "structure": None, "desc": f"Hostel fee - {where} ({n} of {days} days)",
                       "unit": int(round(whole))}])
            lines = [ln for ln in lines if ln["unit"] > 0]
            if not lines:
                continue
            bill("HS", f"INV-{m:%Y%m}-HS-{adm}", f"Hostel Fee - {label}", f"Hostel {m:%Y-%m}", first,
                 date(m.year, m.month, 10), lines,
                 notes=f"{where}; {n} of {days} days" + (f"; {stay['meal_plan']}" if stay["meal_plan"] else ""))
    return out


# ── paying ───────────────────────────────────────────────────────────────────
def _pay(ctx: Ctx, bills: list[dict], fam: dict, staying: set) -> None:
    """Decide every payment: when, how much, how, and any late fee."""
    for b in bills:
        h = habit(ctx, fam.get(b["student_id"], b["student_id"]))
        r = ctx.rng(f"fees:pay:{b['no']}")
        gross = sum(ln["unit"] for ln in b["lines"])
        net = gross - sum(ln.get("discount", 0) for ln in b["lines"])
        b["net"], b["payments"], b["fine"], b["habit"] = net, [], 0, h
        if net <= 0:
            continue
        issued, due = b["issued"], b["due"]
        window = max(1, (due - issued).days)
        kind = h["kind"]
        if b["kind"] == "AD":                           # paid at the counter the day the form is accepted
            plan = [(issued, net)]
        elif b["kind"] == "HS":
            plan = [(issued + timedelta(days=r.randint(1, 12 if kind != "late" else 25)), net)]
        elif kind == "prompt":
            plan = [(issued + timedelta(days=r.randint(2, max(3, int(window * 0.6)))), net)]
        elif kind == "ontime":
            plan = [(due + timedelta(days=r.randint(-7, 6)), net)]
        elif kind == "late":
            plan = [(due + timedelta(days=r.randint(12, 45)), net)]
        else:
            half = int(round(net / 2 / 100.0)) * 100
            plan = [(due + timedelta(days=r.randint(-3, 20)), half), (due + timedelta(days=r.randint(30, 100)), net - half)]
        # Arrears: an irregular family has still not cleared last session's Term 2.
        if (kind == "irregular" and b["kind"] == "T2" and b["y"] == ctx.current.y - 1
                and b["student_id"] in staying and r.random() < 0.6):
            plan = plan[:1]
        # A child leaving clears every due before the TC is issued.
        if b["end"] < ctx.year(b["year"]).end:
            plan = [(min(d, b["end"] - timedelta(days=2)) if d > b["end"] else d, a) for d, a in plan]
            if len(plan) > 1 and sum(a for _, a in plan) < net:
                plan.append((b["end"] - timedelta(days=2), net - sum(a for _, a in plan)))
        paid_so_far = 0
        for i, (d, amount) in enumerate(plan):
            d = max(d, issued)
            if d >= ctx.today:
                break                     # the seed's clock stops at the start of today
            method = h["method"]
            if b["kind"] == "AD":
                method = r.choice(["cheque", "bank", "cash", "online"])
            elif r.random() < 0.12:
                method = r.choice([m for m, _ in METHODS])
            if method in ("cash", "cheque", "card"):
                d = _counter_day(d, issued)
            fine = 0
            if b.get("late"):
                fine = min(late_fee(net + b["fine"] - paid_so_far, due, d), LATE["cap"] - b["fine"])
            b["fine"] += fine
            pay = amount + fine
            b["payments"].append({"on": d, "amount": pay, "method": method, "seq": i + 1, "fine": fine,
                                  "late_on": d if fine else None})
            paid_so_far += pay
        b["late_on"] = next((p["late_on"] for p in reversed(b["payments"]) if p["late_on"]), None)
        # Still owing past the grace period: the late fee stands as of today, as the
        # daily sweep (fee_config.py:1137-1220) would have left it.
        owing = net + b["fine"] - paid_so_far
        if b.get("late") and owing > 0:
            fine = min(late_fee(owing, due, ctx.today), LATE["cap"] - b["fine"])
            if fine > 0:
                b["fine"] += fine
                b["late_on"] = ctx.today


def _counter_day(d: date, floor: date) -> date:
    """The fee counter is open Monday to Saturday on days the school is."""
    x = d
    for _ in range(30):
        if x.weekday() < 6 and x not in cal.ALL_CLOSED:
            return max(x, floor)
        x += timedelta(days=1)
    return d


def _bounces(ctx: Ctx, bills: list[dict], fam: dict) -> None:
    """Two cheques that came back: a bounce charge bill, and the fee paid again by UPI."""
    r = ctx.rng("fees:bounce")
    chq = sorted([b for b in bills if b["payments"] and b["payments"][0]["method"] == "cheque"
                  and b["kind"] in ("T1", "AN") and b["y"] in (ctx.current.y - 1, ctx.current.y)
                  and b["payments"][0]["on"] + timedelta(days=30) < ctx.today], key=lambda b: b["no"])
    for b in r.sample(chq, min(2, len(chq))):
        first = b["payments"][0]
        bounced_on = first["on"]
        b["bounced"] = {"on": bounced_on, "amount": first["amount"] - first["fine"],
                        "reason": r.choice(["Insufficient funds", "Signature differs"])}
        repay = _counter_day(bounced_on + timedelta(days=r.randint(4, 9)), bounced_on)
        first.update(on=repay, method="upi", bounced_cheque=True)
        b["bounce_bill"] = {"issued": bounced_on + timedelta(days=1), "paid": repay}


def _ref(method: str, r, h: dict, no: str, seq: int) -> str | None:
    if method == "upi":
        return f"UPI/{r.randint(10**11, 10**12 - 1)}"
    if method == "online":
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789"
        return "pay_" + "".join(r.choice(alphabet) for _ in range(14))
    if method == "bank":
        return f"NEFT/{h['bank'][0].split()[0].upper()[:4]}{r.randint(10**9, 10**10 - 1)}"
    if method == "card":
        return f"POS {r.randint(100000, 999999)} (card ending {r.randint(1000, 9999)})"
    if method == "cheque":
        return None
    return None


def _write(ctx: Ctx, bills: list[dict], bill_to: dict, cfg: dict) -> None:
    cur = ctx.cur
    inv_rows, extra = [], []
    for b in bills:
        if b.get("bounce_bill"):
            bb = b["bounce_bill"]
            extra.append({**{k: b[k] for k in ("student_id", "student_name", "year_id", "year", "class_id", "section_id",
                                                "enrollment_id", "adm", "y", "end")},
                          "kind": "BC", "no": f"INV-{b['y']}-BC-{b['adm']}", "title": "Cheque bounce charges",
                          "period": "Cheque bounce", "issued": bb["issued"], "due": bb["issued"] + timedelta(days=7),
                          "lines": [{"component": None, "structure": None,
                                     "desc": f"Cheque returned unpaid ({b['bounced']['reason'].lower()})", "unit": 500}],
                          "net": 500, "fine": 0, "habit": b["habit"],
                          "payments": [{"on": bb["paid"], "amount": 500, "method": "upi", "seq": 1, "fine": 0}]})
    bills = bills + extra
    for b in bills:
        gross = sum(ln["unit"] for ln in b["lines"])
        disc = sum(ln.get("discount", 0) for ln in b["lines"])
        amount = gross - disc + b["fine"]
        hh = 9 + sum(map(ord, b["no"])) % 3
        inv_rows.append((ctx.school, bill_to.get(b["student_id"], ctx.principal), b["student_id"], b["student_name"],
                         b.get("fee_item"), b["title"], amount, 0, b["due"], "pending", ctx.principal,
                         ctx.at(b["issued"], hh, 5), ctx.at(b["issued"], hh, 5), disc, b["fine"], b["no"], b["year_id"],
                         b["class_id"], b["section_id"], b["enrollment_id"], gross, 0, 0, b["issued"], b["period"],
                         b.get("notes"), "Fees once paid are not refundable, except the caution deposit."
                         if b["kind"] in ("AD", "AN") else None, b.get("late_on")))
    cols = ["school_id", "recipient_user_id", "student_id", "student_name", "fee_item_id", "title", "amount",
            "amount_paid", "due_date", "status", "issued_by", "created_at", "updated_at", "discount", "fine",
            "invoice_no", "academic_year_id", "class_id", "section_id", "enrollment_id", "subtotal", "tax_total",
            "refunded", "issued_on", "period_label", "notes", "terms", "late_fee_applied_on"]
    ctx.bulk("invoices", cols, inv_rows, conflict="(school_id, invoice_no) WHERE invoice_no IS NOT NULL",
             update=[c for c in cols if c not in ("school_id", "amount_paid", "status", "refunded")])
    ctx.count("invoices", len(inv_rows))
    ids = dict(ctx.all("SELECT invoice_no, id FROM invoices WHERE school_id=%s AND invoice_no ~ %s", (ctx.school, OWN_INV)))
    want = {b["no"] for b in bills}

    # Lines: the seed's own invoices get theirs rewritten whole.
    own_ids = [ids[n] for n in want]
    cur.execute("DELETE FROM invoice_items WHERE invoice_id = ANY(%s)", (own_ids,))
    items = []
    for b in bills:
        iid = ids[b["no"]]
        for seq, ln in enumerate(b["lines"], start=1):
            disc = ln.get("discount", 0)
            items.append((ctx.school, iid, ln["component"], ln["structure"], ln["desc"][:240], 1, ln["unit"], disc, 0, 0,
                          ln["unit"] - disc, Jsonb(ln.get("concessions", [])), b["due"], seq, ctx.at(b["issued"], 9, 6)))
        if b["fine"]:
            items.append((ctx.school, iid, None, None, f"Late fee ({b['late_on'].isoformat()})", 1, b["fine"], 0, 0, 0,
                          b["fine"], Jsonb([]), None, 900, ctx.at(b["late_on"], 10, 0)))
    ctx.bulk("invoice_items", ["school_id", "invoice_id", "component_id", "structure_id", "description", "quantity",
                               "unit_amount", "discount", "tax_rate", "tax_amount", "amount", "concessions", "due_date",
                               "seq", "created_at"], items)
    ctx.count("invoice lines", len(items))

    # Payments, and the cheques behind the cheque ones.
    pay_rows, receipts, cheques = [], set(), []
    for b in bills:
        h = b["habit"]
        for p in b["payments"]:
            rno = f"RCP-{b['no'][4:]}" + (f"-{p['seq']}" if p["seq"] > 1 else "")
            receipts.add(rno)
            r = ctx.rng(f"fees:ref:{rno}")
            method = p["method"]
            chq_no = f"{r.randint(100000, 999999)}"
            ref = _ref(method, r, h, b["no"], p["seq"])
            if method == "cheque":
                ref = f"Chq {chq_no} {h['bank'][0]}"
                cheques.append({"no": chq_no, "bank": h["bank"], "amount": p["amount"], "on": p["on"], "rno": rno,
                                "invoice": ids[b["no"]], "student": b["student_id"], "name": b["student_name"]})
            counter = method in ("cash", "cheque", "card", "bank")
            hh, mm = (r.randint(9, 15), r.randint(0, 59)) if counter else (r.randint(7, 22), r.randint(0, 59))
            pay_rows.append((ctx.school, ids[b["no"]], p["amount"], method, ref, "success",
                             bill_to.get(b["student_id"]) if not counter else ctx.principal, ctx.at(p["on"], hh, mm),
                             ctx.at(p["on"], hh, mm), rno, p["on"], 0,
                             "Includes late fee" if p["fine"] else None,
                             r.choice(COUNTER) if counter else ("Razorpay" if method == "online" else "UPI (school QR)")))
            if p.get("bounced_cheque"):
                bc = b["bounced"]
                cheques.append({"no": chq_no[::-1], "bank": h["bank"], "amount": bc["amount"], "on": bc["on"], "rno": None,
                                "invoice": ids[b["no"]], "student": b["student_id"], "name": b["student_name"],
                                "bounced": bc, "bounce_invoice": ids[f"INV-{b['y']}-BC-{b['adm']}"]})
    pcols = ["school_id", "invoice_id", "amount", "method", "reference", "status", "paid_by", "created_at", "updated_at",
             "receipt_no", "paid_on", "refunded", "notes", "collected_by_name"]
    ctx.bulk("payments", pcols, pay_rows, conflict="(school_id, receipt_no) WHERE receipt_no IS NOT NULL",
             update=[c for c in pcols if c not in ("school_id", "refunded")])
    ctx.count("payments", len(pay_rows))
    # Cheques the seed wrote on its own bills that the story no longer has: an
    # earlier run's. (A cheque a person records is made by the API, with now() as
    # its created_at; the seed's are back-dated to the day they came in.)
    # Two cheques handed in this week for Term 2, not yet banked.
    r = ctx.rng("fees:cheques-in-hand")
    open_t2 = sorted([b for b in bills if b["kind"] == "T2" and b["y"] == ctx.current.y and not b["payments"]],
                     key=lambda b: b["no"])
    for b in r.sample(open_t2, min(2, len(open_t2))):
        cheques.append({"no": f"{r.randint(100000, 999999)}", "bank": b["habit"]["bank"], "amount": b["net"],
                        "on": cal.prev_school_day(ctx.today - timedelta(days=r.randint(0, 2))), "rno": None,
                        "invoice": ids[b["no"]], "student": b["student_id"], "name": b["student_name"], "in_hand": True})
    keep = [(c["invoice"], c["no"]) for c in cheques]
    cur.execute("""DELETE FROM fee_cheques c USING invoices i
                    WHERE i.id=c.invoice_id AND c.school_id=%s AND i.invoice_no ~ %s
                      AND (c.created_at AT TIME ZONE 'Asia/Kolkata')::time = '11:00'
                      AND NOT ((c.invoice_id, c.cheque_no) IN (SELECT * FROM unnest(%s::uuid[], %s::text[])))""",
                (ctx.school, OWN_INV, [k[0] for k in keep], [k[1] for k in keep]))
    # A seed receipt the story no longer has (an earlier run's, or demo_school's) goes,
    # unless a refund or cheque someone recorded hangs off it.
    cur.execute("""DELETE FROM payments p WHERE p.school_id=%s AND p.receipt_no ~ %s AND NOT (p.receipt_no = ANY(%s))
                     AND NOT EXISTS (SELECT 1 FROM fee_refunds f WHERE f.payment_id=p.id)
                     AND NOT EXISTS (SELECT 1 FROM fee_cheques c WHERE c.payment_id=p.id)""",
                (ctx.school, OWN_RCP, list(receipts)))
    stale = [i for n, i in ids.items() if n not in want]
    if stale:
        cur.execute("""DELETE FROM invoice_items WHERE invoice_id = ANY(%s)
                        AND invoice_id NOT IN (SELECT invoice_id FROM payments) """, (stale,))
        cur.execute("""DELETE FROM invoices i WHERE i.id = ANY(%s)
                        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id=i.id)
                        AND NOT EXISTS (SELECT 1 FROM fee_refunds f WHERE f.invoice_id=i.id)""", (stale,))

    pid = dict(ctx.all("SELECT receipt_no, id FROM payments WHERE school_id=%s AND receipt_no ~ %s", (ctx.school, OWN_RCP)))
    for c in cheques:
        received = _counter_day(c["on"] - timedelta(days=3), c["on"] - timedelta(days=6))
        if c.get("in_hand"):
            received = c["on"]
            vals = {"status": "received", "deposited_on": None, "cleared_on": None, "payment_id": None}
        elif c.get("bounced"):
            bc = c["bounced"]
            received = bc["on"] - timedelta(days=4)
            vals = {"status": "bounced", "deposited_on": received + timedelta(days=1), "bounced_on": bc["on"],
                    "bounce_reason": bc["reason"], "bounce_charge": 500, "bounce_invoice_id": c["bounce_invoice"],
                    "payment_id": None, "cleared_on": None}
        else:
            vals = {"status": "cleared", "deposited_on": received + timedelta(days=1), "cleared_on": c["on"],
                    "payment_id": pid.get(c["rno"])}
        ctx.upsert_by("fee_cheques", {"school_id": ctx.school, "invoice_id": c["invoice"], "cheque_no": c["no"]}, {
            "student_id": c["student"], "student_name": c["name"], "bank_name": c["bank"][0], "branch": c["bank"][1],
            "amount": c["amount"], "cheque_date": received, "received_on": received,
            "deposit_account": DEPOSIT_ACCOUNT, "created_by": ctx.principal, "created_at": ctx.at(received, 11),
            **vals})
    ctx.count("cheques", len(cheques))


def _refunds(ctx: Ctx, rows: list[dict]) -> None:
    """Caution deposits back to the children who left, once the TC is out."""
    left = {}
    for e in rows:
        if e["status"] in ("transferred", "completed", "withdrawn") and e["left_on"]:
            left[e["student_id"]] = e
    n = 0
    for sid, e in sorted(left.items(), key=lambda kv: kv[1]["adm"]):
        row = ctx.dicts("""SELECT i.id AS invoice_id, i.invoice_no, p.id AS payment_id, p.method, i.amount_paid
                             FROM invoices i JOIN payments p ON p.invoice_id=i.id AND p.status='success'
                            WHERE i.school_id=%s AND i.student_id=%s AND i.invoice_no LIKE 'INV-%%-AD-%%'
                            ORDER BY p.paid_on LIMIT 1""", (ctx.school, sid))
        if not row:
            continue
        row = row[0]
        r = ctx.rng(f"fees:refund:{e['adm']}")
        approved = cal.next_school_day(e["left_on"] + timedelta(days=r.randint(6, 15)))
        paid = cal.next_school_day(approved + timedelta(days=r.randint(3, 10)))
        status = "paid" if paid <= ctx.today else ("approved" if approved <= ctx.today else "requested")
        method = "bank" if row["method"] != "cash" else "cash"
        ctx.upsert_by("fee_refunds", {"school_id": ctx.school, "invoice_id": row["invoice_id"],
                                      "reason": "Caution deposit refund on leaving"}, {
            "refund_no": f"RFD-{paid.year}-{e['adm']}" if status == "paid" else None,
            "payment_id": row["payment_id"], "student_id": sid, "amount": CAUTION, "method": method,
            "reference": f"NEFT/HDFC{r.randint(10**9, 10**10 - 1)}" if status == "paid" and method == "bank" else None,
            "status": status, "requested_by": ctx.principal,
            "approved_by": ctx.principal if status != "requested" else None,
            "approved_on": approved if status != "requested" else None, "paid_on": paid if status == "paid" else None,
            "notes": f"{e['class']} {e['year']} - left {e['left_on']:%d %b %Y}",
            "created_at": ctx.at(min(e["left_on"] + timedelta(days=3), ctx.today), 12)})
        n += 1
    ctx.count("refunds", n)


def _submissions(ctx: Ctx) -> None:
    """Parents telling the office they have paid (Fees > Submissions)."""
    rows = ctx.dicts("""
        SELECT p.id AS payment_id, p.invoice_id, p.amount, p.reference, p.paid_on, p.method,
               i.student_id, i.student_name, g.first_name || ' ' || coalesce(g.last_name,'') AS parent, g.phone
          FROM payments p JOIN invoices i ON i.id=p.invoice_id
          JOIN student_guardians sg ON sg.student_id=i.student_id AND sg.is_primary
          JOIN guardians g ON g.id=sg.guardian_id
         WHERE p.school_id=%s AND p.receipt_no ~ %s AND p.method IN ('upi','bank')
         ORDER BY p.receipt_no""", (ctx.school, OWN_RCP))
    r = ctx.rng("fees:submissions")
    picked = [x for x in rows if r.random() < 0.025]
    recent = sorted((x for x in rows if (ctx.today - x["paid_on"]).days < 12), key=lambda x: x["paid_on"])[-6:]
    picked += [x for x in recent if x not in picked]
    # An earlier run's that the story no longer has (a parent's own carries submitted_by).
    ctx.cur.execute("""DELETE FROM fee_submissions f USING payments p
                        WHERE p.id=f.payment_id AND f.school_id=%s AND f.submitted_by IS NULL
                          AND p.receipt_no ~ %s AND NOT (f.payment_id = ANY(%s))""",
                    (ctx.school, OWN_RCP, [x["payment_id"] for x in picked]))
    ctx.cur.execute("""DELETE FROM fee_submissions f WHERE f.school_id=%s AND f.submitted_by IS NULL
                          AND f.payment_id IS NULL AND f.invoice_id IN
                              (SELECT id FROM invoices WHERE invoice_no ~ %s)""", (ctx.school, OWN_INV))
    for x in picked:
        recent = (ctx.today - x["paid_on"]).days < 4
        status = "new" if recent else ("acknowledged" if (ctx.today - x["paid_on"]).days < 10 else "resolved")
        ctx.upsert_by("fee_submissions", {"school_id": ctx.school, "payment_id": x["payment_id"]}, {
            "invoice_id": x["invoice_id"], "student_id": x["student_id"], "student_name": x["student_name"],
            "parent_name": x["parent"].strip(), "contact": x["phone"], "purpose": "fee_payment", "amount": x["amount"],
            "reference": x["reference"],
            "message": r.choice(["Paid through UPI, please update the receipt.", "Transferred by NEFT today.",
                                 "Payment done. Kindly confirm.", "Fee paid, reference attached."]),
            "status": status, "created_at": ctx.at(x["paid_on"], 20, r.randint(0, 59))})
    ctx.count("fee submissions", len(picked))


def _reconcile(ctx: Ctx) -> None:
    """Totals and statuses from the money itself (fee_engine.payment_status, unpaid stored pending)."""
    cur = ctx.cur
    cur.execute("""UPDATE payments p SET refunded = coalesce((SELECT sum(f.amount) FROM fee_refunds f
                                                         WHERE f.payment_id=p.id AND f.status='paid'), 0)
                    WHERE p.school_id=%s AND p.receipt_no ~ %s""", (ctx.school, OWN_RCP))
    cur.execute("""
        UPDATE invoices i SET
          amount_paid = coalesce((SELECT sum(p.amount) FROM payments p WHERE p.invoice_id=i.id AND p.status='success'), 0),
          refunded = coalesce((SELECT sum(f.amount) FROM fee_refunds f WHERE f.invoice_id=i.id AND f.status='paid'), 0)
         WHERE i.school_id=%s AND i.invoice_no ~ %s""", (ctx.school, OWN_INV))
    cur.execute("""
        UPDATE invoices i SET status = CASE
            WHEN amount_paid >= amount AND amount > 0 AND refunded > 0 AND refunded >= amount_paid THEN 'refunded'
            WHEN amount_paid >= amount AND amount > 0 AND refunded > 0 THEN 'partially_refunded'
            WHEN amount_paid >= amount AND amount > 0 THEN 'paid'
            WHEN amount_paid > 0 THEN 'partial'
            ELSE 'pending' END,
          updated_at = greatest(i.created_at, coalesce((SELECT max(p.created_at) FROM payments p WHERE p.invoice_id=i.id), i.created_at))
         WHERE i.school_id=%s AND i.invoice_no ~ %s AND i.status <> 'cancelled'""", (ctx.school, OWN_INV))
