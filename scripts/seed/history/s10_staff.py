"""The staff room since April 2024: who they are, who came and went, their leave
and their daily register.

* Profiles: the keys the Add Employee form writes (staff/AddTeacherForm.tsx) for
  all of today's staff, the principal (EMP-000, linked to the principal's login,
  so self_link.py never invents an EMP-PRINCIPAL row) and the people who left.
* Leavers (s10_plan.FORMER): inactive, a completed staff_exits row with every
  clearance item done and profile.leaving; one resignation is being served now.
  The full and final settlement needs their salary, so s55_payroll writes it.
* Promotions and moves (staff_transfers) whose "to" is the designation today.
* Departments (module_records "departments"), leave types and allotments.
  Designation masters (designation_privileges) are NOT seeded: saving them
  grants office modules (skolar_common/module_access.py), so a seeded list would
  change what employees can open. The pickers fall back to their defaults.
* Leave: casual, sick, earned (non-teaching), maternity and the odd unpaid day,
  per calendar year within each type's allotment (hr.py balances are per
  calendar year), never overlapping; old ones decided, only upcoming ones pending.
* Staff attendance every school day each person was employed: absent on
  approved leave (hr.py _lop_days: an absence covered by paid leave is not loss
  of pay), the odd unexplained absence (which payroll docks), late arrivals after
  the 07:50 rule, each logged in Late / Early Management too.
* Teacher feedback after each PTM, duty rotas, work allocation, audit events.

demo_school.py's earlier versions wrote 16 leave requests and 16 feedback rows of
their own (fixed reasons and comments, submitted by the principal); those exact
rows are replaced by this history.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

import people_data as P
import school_calendar as cal
from ctx import Ctx, Jsonb
from demo import BOYS, GIRLS, SURNAMES
from s10_plan import (FORMER, GO_LIVE, IN_PROGRESS_EXIT, JOINERS, PRINCIPAL, PROMOTIONS, category_of,
                      department_of, grade_of, staff_rows, window)

HISTORY_FROM = date(2024, 4, 1)
LATE_RULE = "07:50"

LEAVE_TYPES = [
    {"code": "casual", "name": "Casual Leave", "validity": "Yearly", "paid": True, "default_days": 8, "enabled": True},
    {"code": "sick", "name": "Sick Leave", "validity": "Yearly", "paid": True, "default_days": 8, "enabled": True},
    {"code": "earned", "name": "Earned Leave", "validity": "Yearly", "paid": True, "default_days": 12, "enabled": True},
    {"code": "maternity", "name": "Maternity Leave", "validity": "On Occassion", "paid": True, "default_days": 182,
     "enabled": True},
    {"code": "unpaid", "name": "Unpaid Leave", "validity": "Yearly", "paid": False, "default_days": 20, "enabled": True},
]
TYPE_NAME = {t["code"]: t["name"] for t in LEAVE_TYPES}
REASONS = {
    "casual": ["Family function in Mysuru", "Child's school annual day", "House shifting", "Bank and property work",
               "Sister's wedding", "Personal work", "Attending a relative's housewarming", "Passport appointment",
               "Festival at native place", "Parent-teacher meeting at my child's school"],
    "sick": ["Fever and cold", "Viral fever", "Migraine", "Dental treatment", "Stomach infection",
             "Doctor's appointment", "Back pain", "Eye infection (conjunctivitis)", "Dengue - doctor advised rest"],
    "earned": ["Family trip to native place", "Annual vacation", "Pilgrimage to Tirupati", "Visiting parents in Kerala",
               "Rest after surgery"],
    "unpaid": ["Personal emergency", "Extended stay at native place", "Family emergency"],
    "maternity": ["Maternity leave"],
}
OLD_DEMO_LEAVE = {"casual": "Family function", "sick": "Fever", "earned": "Travel home", "unpaid": "Personal work"}
OLD_DEMO_FEEDBACK = ["Explains concepts clearly with examples.", "Responds quickly to messages about homework.",
                     "Gives extra time to children who need it.", "My child enjoys these classes."]
DEPARTMENTS = [
    ("Administration", "Principal's office and school administration"), ("Academics", "Academic coordination"),
    ("Mathematics", "Mathematics, Classes 1-12"), ("Science", "Science, Physics, Chemistry and Biology"),
    ("English", "English language and literature"), ("Languages", "Hindi and Sanskrit"),
    ("Social Science", "History, Geography, Civics"), ("Commerce", "Economics, Accountancy, Business Studies"),
    ("Computer Science", "Computers and the ICT lab"), ("Primary", "EVS and pre-primary"),
    ("Arts", "Art & Craft and Music"), ("Physical Education", "Sports and PE"),
    ("Accounts", "Fees and accounts office"), ("Front Office", "Reception and admissions desk"),
    ("Library", "School library"), ("Laboratory", "Science labs"), ("Chemistry Lab", "Chemistry lab"),
    ("Physics Lab", "Physics lab"), ("Health & Wellness", "Infirmary and counselling"), ("IT", "Network and devices"),
    ("Transport", "School buses"), ("Security", "Campus security"),
    ("Housekeeping", "Cleaning and upkeep of classrooms and campus"), ("Maintenance", "Electrical work and grounds"),
]


def run(ctx: Ctx) -> None:
    _people(ctx)
    staff = staff_rows(ctx)
    _departments_and_leave_setup(ctx, staff)
    _moves_and_exits(ctx, staff)
    leaves = _leave(ctx, staff)
    _attendance(ctx, staff, leaves)
    _feedback(ctx, staff)
    _rotas(ctx, staff)


# ── people ─────────────────────────────────────────────────────────────────────
PG = {"Mathematics": "M.Sc. Mathematics", "Science": "M.Sc. Physics", "Physics": "M.Sc. Physics",
      "Chemistry": "M.Sc. Chemistry", "Biology": "M.Sc. Zoology", "English": "M.A. English", "Hindi": "M.A. Hindi",
      "Sanskrit": "M.A. Sanskrit", "Social Science": "M.A. History", "Economics": "M.A. Economics",
      "Accountancy": "M.Com", "Business Studies": "M.Com, MBA", "Computer Science": "MCA"}
UG = {"Mathematics": "B.Sc. Mathematics", "Science": "B.Sc. (PCM)", "Physics": "B.Sc. Physics",
      "Chemistry": "B.Sc. Chemistry", "Biology": "B.Sc. (CBZ)", "English": "B.A. English", "Hindi": "B.A. Hindi",
      "Sanskrit": "B.A. Sanskrit", "Social Science": "B.A. History", "Economics": "B.A. Economics",
      "Accountancy": "B.Com", "Business Studies": "B.Com", "Computer Science": "B.Sc. Computer Science"}
OTHER = {"Environmental Studies": "B.Sc., D.El.Ed.", "Art & Craft": "BFA (Painting)", "Music & Rhymes": "B.Music (Carnatic)",
         "Physical Education": "B.P.Ed.", "Principal": "M.Sc. Chemistry, M.Ed., Ph.D.", "Vice Principal": "M.A. English, M.Ed.",
         "Academic Coordinator": "M.Sc. Mathematics, B.Ed.", "Administrative Officer": "MBA (HR)",
         "Front Office Executive": "B.Com", "Librarian": "M.Lib.I.Sc.", "Lab Assistant": "B.Sc.",
         "School Nurse": "GNM (Nursing)", "Counsellor": "M.A. Psychology", "IT Administrator": "B.E. Computer Science",
         "Transport In-charge": "B.A.", "Bus Driver": "10th Pass, HMV licence", "Security Guard": "10th Pass",
         "Housekeeping Staff": "8th Pass", "Ayah": "10th Pass", "Office Assistant": "12th Pass",
         "Electrician": "ITI (Electrician)", "Gardener": "7th Pass"}


def _qualification(rng, designation: str) -> str:
    subj = designation.split("—", 1)[1].strip() if "—" in designation else ""
    if subj in PG:
        return f"{PG[subj] if grade_of(designation).startswith('PGT') or rng.random() < 0.3 else UG[subj]}, B.Ed."
    if designation == "Accountant":
        return rng.choice(["B.Com", "M.Com", "B.Com, Tally ERP 9"])
    return OTHER.get(subj) or OTHER.get(designation, "Graduate")


# The profile fields about the job rather than the person: all a real
# principal's record gets (s10_plan.PRINCIPAL["real"]).
WORK_FACTS = {"department", "staffCategory", "employmentType", "shift", "joiningDate", "joinedEarlier",
              "isHOD", "displayStatus", "reportingTo"}


def _gender(first: str, rng) -> str:
    if first in BOYS or first in P.MEN:
        return "male"
    if first in GIRLS or first in P.WOMEN:
        return "female"
    return rng.choice(["male", "female"])


def _profile(ctx: Ctx, emp: str, first: str, last: str, designation: str, joining: date, gender: str,
             dob: date | None = None, inactive: bool = False) -> dict:
    rng = ctx.rng(f"staff-profile:{emp}")
    age_at_join = rng.randint(23, 31) if joining.year >= 2015 else rng.randint(25, 34)
    if dob is None:
        dob = date(joining.year - age_at_join, rng.randint(1, 12), rng.randint(1, 28))
    addr, pin = P.address(rng)
    married = (ctx.today - dob).days / 365 > 27 and rng.random() < 0.75
    prof = {
        "gender": gender.capitalize(), "dob": dob.isoformat(), "bloodGroup": rng.choice(P.BLOOD),
        "address": addr, "permanentAddress": addr if rng.random() < 0.6 else P.address(rng)[0].replace("Bengaluru", rng.choice(["Mysuru", "Mangaluru", "Hubballi", "Tumakuru", "Kochi", "Chennai"])),
        "city": "Bengaluru", "pincode": pin, "qualification": _qualification(rng, designation),
        "department": department_of(designation), "staffCategory": category_of(designation),
        "employmentType": "Contract" if designation in ("Bus Driver", "Security Guard", "Housekeeping Staff", "Ayah", "Office Assistant", "Electrician", "Gardener") else (
            "Part-time" if emp == "EMP-037" else ("Probation" if joining >= date(2026, 1, 1) else "Full-time")),
        "shift": "Morning" if designation in ("Bus Driver", "Security Guard", "Housekeeping Staff", "Ayah", "Office Assistant", "Electrician", "Gardener") else "General",
        "joiningDate": joining.isoformat(), "joinedEarlier": True,
        "isHOD": designation.startswith("Senior Teacher"),
        "displayStatus": "Inactive" if inactive else "Active",
        "emergencyName": f"{rng.choice(P.MEN if gender == 'female' else P.WOMEN)} {last}",
        "emergencyRelation": "Spouse" if married else rng.choice(["Father", "Mother", "Brother"]),
        "emergencyContact": P.mobile(rng),
    }
    if gender == "female" and married:
        prof["husbandName"] = f"{rng.choice(P.MEN)} {last}"
    else:
        prof["fatherName"] = f"{rng.choice(P.MEN)} {last}"
    if "—" in designation:
        prof["subjects"] = [designation.split("—", 1)[1].strip()]
    years_before = max(0, joining.year - dob.year - 23)
    if years_before >= 1 and designation not in ("Principal",):
        prof["workExperience"] = [{"employer": rng.choice(P.PREVIOUS_SCHOOLS) if "Teacher" in designation else
                                   rng.choice(["Prestige Group", "Infosys BPM", "Apollo Clinic", "Reliance Retail",
                                               "City Hospital", "BMTC", "G4S Security"]),
                                   "role": designation.split("—")[0].strip(),
                                   "years": min(years_before, rng.randint(1, 6))}]
    elif emp == PRINCIPAL["employee_no"]:
        prof["workExperience"] = [{"employer": "Kendriya Vidyalaya, Hebbal", "role": "PGT Chemistry", "years": 14},
                                  {"employer": "National Public School, Koramangala", "role": "Vice Principal", "years": 6}]
    return prof


def _people(ctx: Ctx) -> None:
    cur = ctx.cur
    # The principal's own staff row (self_link.py links by user_id first).
    p = PRINCIPAL
    prof = _profile(ctx, p["employee_no"], p["first_name"], p["last_name"], p["designation"], p["joining"],
                    p["gender"], dob=p["dob"])
    prof["reportingTo"] = "Management (Green Valley Education Trust)"
    phone = "9845012300"
    if p.get("real"):
        # A real person (target.py): how they are employed, and nothing about them.
        prof = {k: v for k, v in prof.items() if k in WORK_FACTS}
        phone = None
    cur.execute("""
        INSERT INTO staff (school_id, employee_no, first_name, last_name, email, phone, designation, status, user_id,
                           profile, created_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,'active',%s,%s,%s)
        ON CONFLICT (school_id, employee_no) DO UPDATE
          SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, designation=EXCLUDED.designation,
              email=EXCLUDED.email, user_id=coalesce(staff.user_id, EXCLUDED.user_id),
              profile=staff.profile || EXCLUDED.profile, created_at=EXCLUDED.created_at""",
        (ctx.school, p["employee_no"], p["first_name"], p["last_name"] or None, p["email"], phone, p["designation"],
         ctx.principal, Jsonb(prof), ctx.at(GO_LIVE, 10)))
    ctx.count("staff (principal)")

    # The people who left.
    for f in FORMER:
        rng = ctx.rng(f"former:{f['employee_no']}")
        prof = _profile(ctx, f["employee_no"], f["first_name"], f["last_name"], f["designation"], f["joining"],
                        f["gender"], inactive=True)
        ctx.one("""
            INSERT INTO staff (school_id, employee_no, first_name, last_name, email, phone, designation, status,
                               profile, created_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,'inactive',%s,%s)
            ON CONFLICT (school_id, employee_no) DO UPDATE
              SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, designation=EXCLUDED.designation,
                  email=EXCLUDED.email, status='inactive', profile=staff.profile || EXCLUDED.profile,
                  created_at=EXCLUDED.created_at
            RETURNING id""",
            (ctx.school, f["employee_no"], f["first_name"], f["last_name"],
             f"{f['first_name'].lower()}.{f['last_name'].lower()}@greenvalley.edu", P.mobile(rng), f["designation"],
             Jsonb(prof), ctx.at(GO_LIVE, 10)))
        ctx.count("staff (former)")

    # Today's staff: the profile the office filled in.
    rows = ctx.dicts("""SELECT id, employee_no, first_name, coalesce(last_name,'') AS last_name, designation
                          FROM staff WHERE school_id=%s AND employee_no ~ '^EMP-[0-9]{3}$'
                           AND employee_no <> ALL(%s) ORDER BY employee_no""",
                     (ctx.school, [p["employee_no"]] + [f["employee_no"] for f in FORMER]))
    head_of = {}
    for r in rows:
        if r["designation"].startswith("Senior Teacher"):
            head_of[r["designation"].split("—", 1)[1].strip()] = f"{r['first_name']} {r['last_name']}"
    for r in rows:
        emp, desig = r["employee_no"], r["designation"]
        rng = ctx.rng(f"joining:{emp}")
        if emp in JOINERS:
            joining = JOINERS[emp]
        elif desig.startswith("Senior Teacher") or desig in ("Vice Principal", "Administrative Officer"):
            joining = date(rng.randint(2009, 2016), 6, rng.choice([1, 2, 3]))
        elif emp == "EMP-102":
            joining = date(2012, 6, 4)
        else:
            joining = date(rng.randint(2012, 2023), rng.choice([4, 6, 6, 6, 7]), rng.choice([1, 2, 3, 4]))
            joining = max(joining, date(2012, 4, 1))
        gender = _gender(r["first_name"], rng)
        prof = _profile(ctx, emp, r["first_name"], r["last_name"], desig, joining, gender)
        subj = desig.split("—", 1)[1].strip() if "—" in desig else None
        if subj and not desig.startswith("Senior Teacher") and subj in head_of:
            prof["reportingTo"] = head_of[subj]
        elif "Teacher" in desig:
            prof["reportingTo"] = "Nikhil Jain" if emp != "EMP-102" else "Aditi Joshi"
        elif desig in ("Vice Principal", "Academic Coordinator", "Administrative Officer"):
            prof["reportingTo"] = f"{PRINCIPAL['first_name']} {PRINCIPAL['last_name']}".strip()
        else:
            prof["reportingTo"] = "Kavya Verma"
        if emp == "EMP-110":
            prof["department"] = "Physics Lab"           # after the 2025 move (PROMOTIONS)
        elif desig == "Lab Assistant":
            prof["department"] = "Chemistry Lab" if emp == "EMP-111" else "Laboratory"
        cur.execute("UPDATE staff SET profile = profile || %s, created_at=%s WHERE id=%s",
                    (Jsonb(prof), ctx.at(max(joining, GO_LIVE), 10), r["id"]))
        ctx.count("staff profiles")


# ── departments, leave types ───────────────────────────────────────────────────
def _departments_and_leave_setup(ctx: Ctx, staff: list[dict]) -> None:
    for name, desc in DEPARTMENTS:
        ctx.record("departments", {"name": name}, {"description": desc, "enabled": "Enabled"},
                   created=ctx.at(date(2024, 3, 20), 11))
        ctx.count("departments")
    ctx.setting("leave_types", {"types": LEAVE_TYPES})
    current = ctx.one("SELECT value FROM school_settings WHERE school_id=%s AND key='leave_allotments'", (ctx.school,)) or {}
    allot = dict((current or {}).get("allotments") or {})
    for s in staff:
        teaching = "Teacher" in s["designation"] or s["designation"] in ("Principal", "Vice Principal", "Academic Coordinator")
        allot[str(s["id"])] = {"Casual Leave": 8, "Sick Leave": 8, "Earned Leave": 0 if teaching else 12,
                               "Unpaid Leave": 20, "Maternity Leave": 182 if s["employee_no"] == "EMP-015" else 0}
    ctx.setting("leave_allotments", {"allotments": allot})
    ctx.record("attendance-settings", {"rule": "Staff late arrival"}, {
        "appliesTo": "Employees", "kind": "Late arrival", "time": LATE_RULE, "action": "Mark Late",
        "notes": "Staff sign in by 7:50 for the 8:00 assembly."}, created=ctx.at(date(2024, 3, 20), 12))


# ── promotions, moves, exits ───────────────────────────────────────────────────
def _audit(ctx: Ctx, action: str, entity, summary: str, when: datetime) -> None:
    ctx.upsert_by("audit_events", {"school_id": ctx.school, "action": action, "entity_id": entity, "created_at": when},
                  {"actor_user_id": ctx.principal, "entity_type": "staff", "summary": summary})
    ctx.count("audit events")


def _moves_and_exits(ctx: Ctx, staff: list[dict]) -> None:
    by_emp = {s["employee_no"]: s for s in staff}
    for m in PROMOTIONS:
        s = by_emp[m["employee_no"]]
        when = ctx.at(m["effective"] - timedelta(days=6), 12)
        ctx.upsert_by("staff_transfers", {"school_id": ctx.school, "staff_id": s["id"], "effective_from": m["effective"]}, {
            "from_department": m.get("from_department"), "to_department": m.get("to_department"),
            "from_designation": m.get("from_designation"), "to_designation": m.get("to_designation"),
            "order_no": m["order_no"], "reason": m["reason"], "created_by": ctx.principal, "created_at": when})
        changes = []
        if m.get("to_designation"):
            changes.append(f"designation {m['from_designation']} -> {m['to_designation']}")
        if m.get("to_department"):
            changes.append(f"department {m['from_department']} -> {m['to_department']}")
        _audit(ctx, "staff.transfer", s["id"],
               f"{s['first_name']} {s['last_name']}: {', '.join(changes)} from {m['effective']}", when)
        ctx.count("staff transfers")

    for f in FORMER:
        s = by_emp[f["employee_no"]]
        decided = f["submitted_on"] + timedelta(days=2)
        clearance = []
        for i, (key, label) in enumerate(CLEARANCE):
            done_on = min(f["lwd"], decided + timedelta(days=5 + i * 3))
            clearance.append({"key": key, "label": label, "done": True, "notes": "", "done_on": done_on.isoformat()})
        exit_id = ctx.upsert_by("staff_exits", {"school_id": ctx.school, "staff_id": s["id"], "submitted_on": f["submitted_on"]}, {
            "kind": f["kind"], "reason": f["reason"], "notice_days": f["notice_days"], "last_working_day": f["lwd"],
            "status": "completed", "decided_by": ctx.principal, "decided_on": decided, "clearance": clearance,
            "completed_on": f["lwd"], "created_by": ctx.principal, "created_at": ctx.at(f["submitted_on"], 15)})
        prof = dict(s["profile"] or {})
        prof["leaving"] = {"date": f["lwd"].isoformat(), "kind": f["kind"], "reason": f["reason"], "exit_id": str(exit_id)}
        prof["displayStatus"] = "Inactive"
        ctx.cur.execute("UPDATE staff SET profile=%s, status='inactive' WHERE id=%s", (Jsonb(prof), s["id"]))
        s["profile"] = prof
        name = f"{s['first_name']} {s['last_name']}"
        _audit(ctx, "staff.exit", s["id"], f"{name}: {f['kind'].replace('_', ' ')} recorded, last working day {f['lwd']}",
               ctx.at(f["submitted_on"], 15))
        _audit(ctx, "staff.exit_complete", s["id"], f"{name} left on {f['lwd']} ({f['kind'].replace('_', ' ')}); login none",
               ctx.at(f["lwd"], 17))
        ctx.count("staff exits (completed)")

    e = IN_PROGRESS_EXIT
    s = by_emp[e["employee_no"]]
    clearance = [{"key": k, "label": label, "done": k in ("handover",), "notes": "Counselling records handed to the VP" if k == "handover" else "",
                  "done_on": date(2026, 11, 25).isoformat() if k == "handover" else None} for k, label in CLEARANCE]
    ctx.upsert_by("staff_exits", {"school_id": ctx.school, "staff_id": s["id"], "submitted_on": e["submitted_on"]}, {
        "kind": e["kind"], "reason": e["reason"], "notice_days": e["notice_days"], "last_working_day": e["lwd"],
        "status": "accepted", "decided_by": ctx.principal, "decided_on": e["decided_on"], "clearance": clearance,
        "created_by": ctx.principal, "created_at": ctx.at(e["submitted_on"], 16)})
    _audit(ctx, "staff.exit", s["id"], f"{s['first_name']} {s['last_name']}: resignation recorded, last working day {e['lwd']}",
           ctx.at(e["submitted_on"], 16))
    ctx.count("staff exits (serving notice)")


CLEARANCE = [
    ("handover", "Classes, records and duties handed over"),
    ("assets", "ID card, keys and school property returned"),
    ("library", "Library books returned"),
    ("accounts", "Advances and loans settled"),
    ("access", "E-mail and system access handed back"),
    ("settlement", "Full and final settlement worked out"),
    ("letters", "Relieving and experience letters issued"),
]


# ── leave ──────────────────────────────────────────────────────────────────────
def _span(start: date, n: int, closed_ok: bool = False) -> list[date]:
    """``n`` consecutive school days from ``start`` without crossing a weekend."""
    days = [start]
    d = start
    while len(days) < n:
        d += timedelta(days=1)
        if not cal.is_school_day(d):
            break
        days.append(d)
    return days


def _leave(ctx: Ctx, staff: list[dict]) -> dict:
    """Plan and write every leave request; returns {staff_id: {date: (type, status)}}."""
    cur = ctx.cur
    horizon = ctx.today + timedelta(days=24)
    # Earlier demo_school.py rows (exact reason for their type) give way to this history.
    for ltype, reason in OLD_DEMO_LEAVE.items():
        cur.execute("""DELETE FROM leave_requests WHERE school_id=%s AND leave_type=%s AND reason=%s
                         AND staff_id IN (SELECT id FROM staff WHERE school_id=%s AND employee_no ~ '^EMP-[0-9]{3}$')""",
                    (ctx.school, ltype, reason, ctx.school))
    planned: dict = {}
    keep: set = set()
    for s in staff:
        joined, lwd = window(ctx, s)
        start, end = max(joined, HISTORY_FROM), min(lwd or horizon, horizon)
        if start > end:
            continue
        rng = ctx.rng(f"leave:{s['employee_no']}")
        teaching = "Teacher" in s["designation"] or s["designation"] in ("Principal", "Vice Principal", "Academic Coordinator")
        used: set[date] = set()
        reqs: list[dict] = []
        # Maternity: one teacher in 2025-26.
        if s["employee_no"] == "EMP-015":
            ms, me = date(2025, 7, 14), date(2026, 1, 11)
            reqs.append({"type": "maternity", "from": ms, "to": me, "days": (me - ms).days + 1,
                         "status": "approved", "reason": "Maternity leave (expected delivery 25 July 2025)"})
            d = ms
            while d <= me:
                used.add(d)
                d += timedelta(days=1)
        for year in range(start.year, end.year + 1):
            ys, ye = max(start, date(year, 1, 1)), min(end, date(year, 12, 31))
            if ys > ye:
                continue
            frac = ((ye - ys).days + 1) / 365
            plan = [("casual", min(8, round(rng.randint(3, 7) * frac + 0.4))),
                    ("sick", min(8, round(rng.randint(0, 5) * frac + 0.3)))]
            if not teaching:
                plan.append(("earned", min(12, round(rng.randint(0, 8) * frac))))
            if rng.random() < 0.07:
                plan.append(("unpaid", rng.randint(1, 2)))
            pool = [d for d in cal.school_days(ys, ye) if d not in used]
            for ltype, total in plan:
                left = total
                tries = 0
                while left > 0 and pool and tries < 40:
                    tries += 1
                    n = min(left, {"casual": rng.choice([1, 1, 2]), "sick": rng.choice([1, 2, 2, 3]),
                                   "earned": rng.choice([3, 4, 5]), "unpaid": 1}[ltype])
                    first = rng.choice(pool)
                    span = _span(first, n)
                    if any(d in used for d in span) or any((d - timedelta(days=1)) in used or (d + timedelta(days=1)) in used for d in span):
                        continue
                    for d in span:
                        used.add(d)
                    pool = [d for d in pool if d not in used]
                    reqs.append({"type": ltype, "from": span[0], "to": span[-1], "days": (span[-1] - span[0]).days + 1,
                                 "reason": rng.choice(REASONS[ltype])})
                    left -= len(span)
        # Rejected requests: asked for, refused, the person came in. Only on days
        # not otherwise taken, and never counted against the balance.
        for r in reqs:
            if "status" in r:
                continue
            if r["from"] > ctx.today:
                r["status"] = "pending" if rng.random() < 0.7 else "approved"
            elif r["from"] > ctx.today - timedelta(days=2):
                r["status"] = "approved"
            else:
                r["status"] = "rejected" if (r["type"] in ("casual", "earned") and rng.random() < 0.08) else "approved"
        for r in reqs:
            if r["type"] == "sick":
                applied = ctx.at(r["from"], 7, rng.randint(5, 55))
            else:
                applied = ctx.at(r["from"] - timedelta(days=rng.randint(3, 12)), rng.randint(9, 17), rng.randint(0, 59))
            applied = min(applied, ctx.at(ctx.today, 9))
            decided = None if r["status"] == "pending" else min(applied + timedelta(hours=rng.randint(3, 40)), ctx.at(ctx.today, 12))
            lid = ctx.upsert_by("leave_requests", {"school_id": ctx.school, "staff_id": s["id"], "from_date": r["from"],
                                                   "leave_type": r["type"]}, {
                "to_date": r["to"], "days": r["days"], "reason": r["reason"], "status": r["status"],
                "decided_by": None if r["status"] == "pending" else ctx.principal, "decided_at": decided,
                "created_at": applied, "updated_at": decided or applied})
            keep.add(lid)
            r["id"] = lid
            if r["status"] in ("approved",):
                d = r["from"]
                while d <= r["to"]:
                    planned.setdefault(s["id"], {})[d] = (r["type"], r["status"])
                    d += timedelta(days=1)
            ctx.count(f"leave {r['status']}")
            if s["user_id"] and r["status"] in ("approved", "rejected"):
                title, body = _leave_text(r["status"], TYPE_NAME[r["type"]], r["from"], r["to"])
                ctx.upsert_by("notifications", {"school_id": ctx.school, "user_id": s["user_id"], "kind": "leave",
                                                "reference_id": lid}, {
                    "title": title, "body": body, "created_at": decided,
                    "read_at": None if decided > ctx.at(ctx.today - timedelta(days=10)) else decided + timedelta(hours=5)})
    # Requests this history once wrote and no longer plans (seed reasons only).
    all_reasons = [x for v in REASONS.values() for x in v] + ["Maternity leave (expected delivery 25 July 2025)"]
    cur.execute("""DELETE FROM leave_requests WHERE school_id=%s AND reason = ANY(%s) AND id <> ALL(%s)
                     AND staff_id IN (SELECT id FROM staff WHERE school_id=%s AND employee_no ~ '^EMP-[0-9]{3}$')""",
                (ctx.school, all_reasons, list(keep), ctx.school))
    return planned


def _leave_text(status: str, name: str, f: date, t: date) -> tuple[str, str]:
    def day(d):
        return d.strftime("%d %b %Y")
    span = day(f) if f == t else f"{day(f)} to {day(t)}"
    if status == "approved":
        return f"{name} approved", f"Your {name.lower()} for {span} has been approved."
    return f"{name} not approved", f"Your {name.lower()} for {span} was not approved. Please contact the office."


# ── attendance ─────────────────────────────────────────────────────────────────
def _attendance(ctx: Ctx, staff: list[dict], leaves: dict) -> None:
    cur = ctx.cur
    last = min(ctx.today, ctx.today if ctx.today.weekday() < 5 else ctx.today)
    rows, late_records = [], []
    for s in staff:
        joined, lwd = window(ctx, s)
        start, end = max(joined, HISTORY_FROM), min(lwd or last, last)
        if start > end:
            continue
        rng = ctx.rng(f"staff-att:{s['employee_no']}")
        support = s["designation"] in ("Lab Assistant",) + ("Bus Driver", "Security Guard", "Housekeeping Staff", "Ayah", "Office Assistant", "Electrician", "Gardener")
        p_late = rng.uniform(0.01, 0.06 if support else 0.04)
        p_absent = rng.uniform(0.002, 0.012 if support else 0.006)
        on_leave = leaves.get(s["id"], {})
        name = f"{s['first_name']} {s['last_name']}".strip()
        for d in cal.school_days(start, end):
            if d == ctx.today and ctx.at(d, 8) > datetime.now(ctx.at(d).tzinfo):
                continue
            if d in on_leave:
                status = "absent"
            else:
                x = rng.random()
                status = "absent" if x < p_absent else ("late" if x < p_absent + p_late else "present")
            mark_at = ctx.at(d, 8, rng.randint(5, 40))
            rows.append((ctx.school, "staff", s["id"], d, status, None, ctx.principal, mark_at, mark_at))
            if status == "late":
                t = f"07:{rng.randint(51, 59):02d}" if rng.random() < 0.6 else f"08:{rng.randint(0, 25):02d}"
                late_records.append((s, name, d, t, rng.choice(
                    ["Traffic on the ORR", "Heavy rain", "Metro delay at Baiyappanahalli", "Child unwell in the morning",
                     "Two-wheeler puncture", "Traffic near Marathahalli bridge", "Hospital visit before school", ""])))
    # Seed-written staff rows on a closed day or outside someone's employment are not real; drop them.
    ids = [s["id"] for s in staff]
    cur.execute("""DELETE FROM attendance WHERE school_id=%s AND person_type='staff' AND person_id = ANY(%s)
                     AND marked_by=%s AND date = ANY(%s)""",
                (ctx.school, ids, ctx.principal, sorted(cal.ALL_CLOSED)))
    for s in staff:
        joined, lwd = window(ctx, s)
        cur.execute("""DELETE FROM attendance WHERE school_id=%s AND person_type='staff' AND person_id=%s
                         AND marked_by=%s AND (date < %s OR date > %s)""",
                    (ctx.school, s["id"], ctx.principal, joined, lwd or date(2100, 1, 1)))
    n = ctx.bulk("attendance", ["school_id", "person_type", "person_id", "date", "status", "section_id", "marked_by",
                                "created_at", "updated_at"], rows,
                 conflict="(school_id, person_type, person_id, date)", update=["status", "marked_by", "created_at"])
    ctx.count("staff attendance rows", n)
    # Late / Early Management keeps each late arrival as its own record.
    existing = {(r[0], r[1]) for r in ctx.all("""SELECT data->>'person_id', data->>'date' FROM module_records
                                                  WHERE school_id=%s AND module='attendance-late-early'""", (ctx.school,))}
    new = []
    for s, name, d, t, reason in late_records:
        if (str(s["id"]), d.isoformat()) in existing:
            continue
        data = {"person": name, "person_id": str(s["id"]), "employee_no": s["employee_no"], "date": d.isoformat(),
                "type": "Late In", "time": t, "reason": reason, "marked": "Late", "threshold": LATE_RULE}
        new.append((ctx.school, "attendance-late-early", Jsonb(data), ctx.principal, ctx.at(d, 9, 5), ctx.at(d, 9, 5)))
    ctx.bulk("module_records", ["school_id", "module", "data", "created_by", "created_at", "updated_at"], new)
    ctx.count("late arrivals logged", len(late_records))


# ── feedback, duties, tasks ───────────────────────────────────────────────────
FEEDBACK = {
    5: {"teaching": ["Explains every chapter with real examples; my daughter finally likes the subject.",
                     "Very patient with doubts after class.", "The revision worksheets before the exam helped a lot."],
        "communication": ["Always replies to diary notes the same day.", "Keeps us informed about test dates in advance."],
        "support": ["Gave my son extra practice when he was absent for a week.", "Encourages shy children to speak up."],
        "fairness": ["Marks are explained clearly in the answer sheets."],
        "general": ["Wonderful teacher, thank you!", "My child looks forward to this class every day."]},
    4: {"teaching": ["Good teaching, could give a few more practice questions.", "Clear explanations, sometimes rushes the last chapter."],
        "communication": ["Responds to messages, sometimes a day later.", "Helpful at the PTM."],
        "support": ["Supportive, though homework load is heavy before exams."],
        "fairness": ["Fair in class tests."],
        "general": ["Good teacher overall."]},
    3: {"teaching": ["Pace is too fast for some children.", "Would like more activities in class."],
        "communication": ["Homework is not always written in the diary."],
        "support": ["Needs to give more attention to slower learners."],
        "fairness": ["Not sure how the project marks were given."],
        "general": ["Average experience this term."]},
    2: {"teaching": ["Child finds it hard to follow the lessons."], "communication": ["Did not get a reply to two diary notes."],
        "support": ["Remedial classes were promised but not held."], "fairness": ["Seating arrangement feels unfair."],
        "general": ["Not happy this term."]},
}
FEEDBACK_WINDOWS = [date(2024, 7, 22), date(2024, 10, 28), date(2025, 1, 27), date(2025, 3, 17),
                    date(2025, 7, 21), date(2025, 10, 27), date(2026, 1, 27), date(2026, 3, 16),
                    date(2026, 7, 20), date(2026, 11, 2)]


def _feedback(ctx: Ctx, staff: list[dict]) -> None:
    cur = ctx.cur
    cur.execute("""DELETE FROM teacher_feedback WHERE school_id=%s AND submitted_by=%s AND comment = ANY(%s)""",
                (ctx.school, ctx.principal, OLD_DEMO_FEEDBACK))
    parent = ctx.user_id("parent@demo.skolarbot.com")
    teachers = [s for s in staff if "Teacher" in s["designation"]]
    for w, opened in enumerate(FEEDBACK_WINDOWS):
        if opened > ctx.today:
            continue
        rng = ctx.rng(f"feedback:{opened}")
        present = []
        for s in teachers:
            joined, lwd = window(ctx, s)
            if joined <= opened and (lwd is None or lwd >= opened):
                present.append(s)
        for i in range(rng.randint(22, 34)):
            s = rng.choice(present)
            rating = rng.choices([5, 4, 3, 2], weights=[46, 36, 13, 5])[0]
            category = rng.choice(list(FEEDBACK[rating]))
            when = ctx.at(min(opened + timedelta(days=rng.randint(0, 12)), ctx.today), rng.randint(17, 22), rng.randint(0, 59))
            recent = when > ctx.at(ctx.today - timedelta(days=21))
            status = "new" if recent else ("dismissed" if rating <= 3 and rng.random() < 0.25 else "reviewed")
            role = "student" if rng.random() < 0.25 else "parent"
            ctx.upsert_by("teacher_feedback", {"school_id": ctx.school, "teacher_id": s["id"], "created_at": when}, {
                "submitted_by": parent if (role == "parent" and parent and i % 9 == 0) else None,
                "submitter_role": role, "rating": rating, "category": category,
                "comment": rng.choice(FEEDBACK[rating][category]), "status": status,
                "reviewed_by": None if status == "new" else ctx.principal,
                "reviewed_at": None if status == "new" else when + timedelta(days=rng.randint(2, 9))})
            ctx.count("teacher feedback")


DUTIES = ["Morning gate duty", "Assembly supervision", "Lunch break supervision", "Bus dispersal duty"]
TASKS = [
    ("Set the Half-Yearly question paper - Class {c} {s}", 9, 1), ("Moderate Unit Test answer scripts - Class {c}", 8, 12),
    ("Prepare the Annual Day programme schedule", 1, 5), ("Update the lab stock register", 3, 10),
    ("Compile Class {c} remedial list for {s}", 8, 20), ("Organise the Science Exhibition stalls", 1, 25),
    ("Submit UDISE+ teacher data", 10, 15), ("Prepare the Sports Day house fixtures", 11, 25),
    ("Collect PTM attendance sheets", 7, 30), ("Plan the summer reading list", 3, 15),
    ("Check Class {c} notebooks ({s})", 2, 10), ("Revise the fire drill plan", 6, 20),
]


def _rotas(ctx: Ctx, staff: list[dict]) -> None:
    # Weekly duty rota, Monday of each school week.
    rng = ctx.rng("duty")
    d = date(2024, 6, 3)
    horizon = ctx.today + timedelta(days=7)
    while d <= horizon:
        if cal.is_school_day(d):
            on_duty = [s for s in staff if _employed(ctx, s, d) and s["designation"] not in ("Principal",)
                       and s["employee_no"] != "EMP-000"]
            for duty in DUTIES[: 2 + (d.toordinal() // 7) % 3]:
                s = rng.choice(on_duty)
                name = f"{s['first_name']} {s['last_name']}"
                if d > ctx.today:
                    status = "Scheduled"
                else:
                    status = rng.choices(["Present", "Swapped", "Absent"], weights=[93, 5, 2])[0]
                ctx.record("duty-monitoring", {"duty": duty, "date": d.isoformat()},
                           {"staff": name, "status": status}, created=ctx.at(d - timedelta(days=3), 15))
                ctx.count("duty rota entries")
        d += timedelta(days=7)
    # Work allocation: a few tasks a term.
    rng = ctx.rng("tasks")
    teachers = [s for s in staff if "Teacher" in s["designation"]]
    for year in (2024, 2025, 2026):
        for template, month, day in TASKS:
            deadline = date(year if month >= 4 else year + 1, month, day)
            assigned = deadline - timedelta(days=rng.randint(10, 25))
            if assigned > ctx.today:
                continue
            s = rng.choice([t for t in teachers if _employed(ctx, t, assigned)])
            subj = (s["designation"].split("—", 1)[1].strip() if "—" in s["designation"] else "Mathematics")
            task = template.format(c=rng.choice([6, 7, 8, 9, 10]), s=subj)
            if deadline < ctx.today:
                status = "Completed"
            else:
                status = "In Progress" if rng.random() < 0.6 else "Assigned"
            ctx.record("work-allocation", {"task": task, "deadline": deadline.isoformat()},
                       {"staff": f"{s['first_name']} {s['last_name']}", "status": status}, created=ctx.at(assigned, 11))
            ctx.count("tasks allocated")


def _employed(ctx: Ctx, s: dict, d: date) -> bool:
    joined, lwd = window(ctx, s)
    return joined <= d and (lwd is None or d <= lwd) and s["status"] in ("active", "inactive")


_ = (SURNAMES,)
