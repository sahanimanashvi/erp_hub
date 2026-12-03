"""A pupil's life outside the mark book: health, conduct, activities, leave,
certificates and parent-teacher meetings, for every session on Skolar.

Records (student_records). Every pupil has the annual health check-up each year
they were on the roll in July and August; the youngest get their booster
vaccinations; a few have an allergy or a condition on file from the day they
joined. The infirmary logs first aid, illness and rest. Class teachers note
behaviour (mostly positive), the few discipline cases carry demerits and are
later marked resolved, clubs are joined each June, and the school's own days -
Sports Day, Annual Day, the Science Exhibition, Olympiads - leave achievements.
Every record falls on a day the pupil was on the roll (never after they left,
never in the future). Achievement titles never take the "<what>, <exam name>"
shape that hides a record while that exam is unpublished (student_records.py).

Leave (student_leave_requests). When the register exists (s30), most runs of
absence have a request from home covering exactly those days - a sick note sent
the morning it began, family leave asked for days ahead - and the rest are
absences nobody explained. Requests are decided by the principal; only ones for
days still to come are pending. Without the register, leave is placed on random
school days instead.

Certificates. A Transfer Certificate for every pupil who left - each graduate,
each transfer and withdrawal - dated the day the office issued it, in the
school's TC register; a character certificate for every Class 12 graduate and
PU-college leaver, and a migration certificate for those going out of state;
bonafide, study and fee certificates on request through the years. Numbers run
in date order in the CERT and TC registers (numbering.py, period = calendar
year) and the school's numbering rules are left past the last one issued.

Meetings (ptm_meetings). Each term's PTM week, a share of families meet the
class teacher one to one in school hours: past ones completed with notes and an
outcome (a few cancelled), the December 2026 week scheduled, and a few requests
from parents still waiting for the teacher. Some families left feedback
(ptm-feedback).

Student documents are not seeded: a document row stands for a file the family
uploaded (a birth certificate, an Aadhaar scan), and a generated stand-in would
be a fake document on a real-looking record.
"""
from __future__ import annotations

from datetime import date, timedelta

from ctx import Ctx
from demo import PARENT_EMAIL
from s01_structure import sections_by_year
from s15_ids import Series, drop_stale, free_numbers, numbering, put_many, sid
from s15_operations import _roster
from school_calendar import FUNCTIONS, is_school_day, next_school_day, school_days


def run(ctx: Ctx) -> None:
    roster = _roster(ctx)
    people = _people(ctx)
    records(ctx, roster, people)
    leave(ctx, roster, people)
    certificates(ctx, roster, people)
    meetings(ctx, roster, people)


# ── shared facts ───────────────────────────────────────────────────────────────
def _people(ctx: Ctx) -> dict:
    """Guardians, class teachers and the names the forms print."""
    guardian = {}
    for sid_, gid, first, last, user_id, primary in ctx.all("""
            SELECT sg.student_id, g.id, g.first_name, coalesce(g.last_name,''), g.user_id, sg.is_primary
              FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id
             WHERE sg.school_id=%s ORDER BY sg.is_primary DESC, g.relation""", (ctx.school,)):
        guardian.setdefault(sid_, {"id": gid, "name": f"{first} {last}".strip(), "user": user_id})
    secs = sections_by_year(ctx)
    cur = secs.get(ctx.current.name, {})
    teacher_of_current = {k: v["id"] for k, v in cur.items()}
    ct = {sec: (staff, f"{first} {last or ''}".strip(), user) for sec, staff, first, last, user in ctx.all("""
            SELECT s.id, st.id, st.first_name, st.last_name, st.user_id FROM sections s
              JOIN staff st ON st.id=s.class_teacher_id WHERE s.school_id=%s""", (ctx.school,))}
    # A past section had no class teacher on Skolar: its teacher of record is the
    # primary teacher assigned to it that year if s30 wrote one, else whoever
    # teaches that class and letter now.
    primary = {}
    for sec, staff, first, last, user in ctx.all("""
            SELECT DISTINCT ON (t.section_id) t.section_id, st.id, st.first_name, st.last_name, st.user_id
              FROM teaching_assignments t JOIN staff st ON st.id=t.staff_id
             WHERE t.school_id=%s AND t.role='primary' ORDER BY t.section_id, t.periods_per_week DESC, st.employee_no""",
                                             (ctx.school,)):
        primary[sec] = (staff, f"{first} {last or ''}".strip(), user)
    teacher = {}
    for yname, by in secs.items():
        for key, s in by.items():
            t = ct.get(s["id"]) or ct.get(teacher_of_current.get(key)) or primary.get(s["id"])
            if t:
                teacher[s["id"]] = t
    principal_name = ctx.one("SELECT full_name FROM users WHERE id=%s", (ctx.principal,)) or "Principal"
    demo_parent = ctx.user_id(PARENT_EMAIL)
    return {"guardian": guardian, "teacher": teacher, "principal_name": principal_name, "demo_parent": demo_parent}


def _by(ctx: Ctx, people: dict, r: dict):
    """Who writes a record for this placement: the class teacher if they sign in, else the office."""
    t = people["teacher"].get(r["section_id"])
    return t[2] if t and t[2] else ctx.principal


def _day_in(ctx: Ctx, r: dict, start: date, end: date, rng) -> date | None:
    days = school_days(max(start, r["from"]), min(end, r["to"], ctx.today - timedelta(days=1)))
    return rng.choice(days) if days else None


# ── student records ────────────────────────────────────────────────────────────
CLUBS = [("Club", "Eco Club"), ("Club", "Robotics Club"), ("Club", "Quiz Club"), ("Music", "School Choir"),
         ("Music", "Carnatic Vocal"), ("Dance", "Bharatanatyam"), ("Dance", "Western Dance Troupe"),
         ("Art", "Art and Craft Club"), ("Drama", "Drama Society"), ("Debate", "Debate and MUN Club"),
         ("Sports", "Football Team"), ("Sports", "Basketball Team"), ("Sports", "Chess Club"), ("Other", "Scouts and Guides")]
ALLERGIES = [("Allergy", "Peanut allergy", "Carries an antihistamine; canteen informed."),
             ("Allergy", "Dust allergy", "Sneezing in dusty rooms; seat away from the board."),
             ("Condition", "Mild asthma", "Inhaler kept with the class teacher and in the infirmary."),
             ("Condition", "Wears spectacles", "Front-row seating requested by parents."),
             ("Allergy", "Lactose intolerance", "No milk at snack time."),
             ("Condition", "Type 1 diabetes", "Glucose tablets in the bag; insulin before lunch in the infirmary.")]
INFIRMARY = [("Illness", "Fever in class", "Temperature 100.4 F; parent called, sent home.", "Rest"),
             ("Injury", "Grazed knee at recess", "Cleaned and dressed.", "First Aid"),
             ("Illness", "Headache", "Rested in the infirmary for one period.", "Rest"),
             ("Injury", "Sprained ankle in PE", "Ice pack; parent informed.", "First Aid"),
             ("Illness", "Stomach ache", "ORS given; rested and returned to class.", "Medication"),
             ("Injury", "Nosebleed", "Stopped with pressure; returned to class.", "First Aid"),
             ("Illness", "Vomiting", "Parent collected the child.", "Rest")]
POSITIVE = ["Helped a classmate catch up after illness", "Excellent class presentation", "Consistently neat notebooks",
            "Volunteered at the Children's Day fair", "Returned a lost wallet to the office",
            "Led the class assembly", "Kind to a new student", "Most improved in class participation"]
CONCERN = ["Homework often incomplete", "Distracted in class this week", "Late to school three times this month",
           "Not bringing textbooks", "Quiet and withdrawn lately - counsellor informed"]
DISCIPLINE = [("Minor", "Using a mobile phone in class", 2), ("Minor", "Out of uniform", 1),
              ("Major", "Fight at the bus bay", 5), ("Repeated", "Repeatedly disrupting class", 3),
              ("Minor", "Damaged a library book", 2), ("Major", "Copying in a unit test", 5)]
OLYMPIADS = ["SOF International Maths Olympiad", "SOF National Science Olympiad", "SOF English Olympiad",
             "Inter-school Kannada elocution", "Zonal athletics meet", "CBSE Cluster table tennis",
             "District-level painting competition"]


def records(ctx: Ctx, roster: list[dict], people: dict) -> None:
    rows, seen = [], set()

    def add(r, kind, title, category, points, on, note, by=None):
        if on is None or on > ctx.today or not (r["from"] <= on <= r["to"]):
            return
        if (r["id"], kind, title, on) in seen:      # the same thing twice on one day is one record
            return
        seen.add((r["id"], kind, title, on))
        rows.append((sid("record", r["id"], kind, title, on), r["id"], kind, title, category, points, on, note,
                     by or _by(ctx, people, r), ctx.at(on, 13, 30), ctx.at(on, 13, 30)))

    first_year = {}
    for r in roster:
        first_year.setdefault(r["id"], r["year"])
    for r in roster:
        yr = ctx.year(r["year"])
        rng = ctx.rng(f"records:{r['id']}:{r['year']}")
        y = yr.y
        # The annual health check-up, July-August, by the school doctor's visit.
        d = _day_in(ctx, r, date(y, 7, 8), date(y, 8, 30), rng)
        h = 95 + r["ci"] * 6 + rng.randint(-4, 6)
        add(r, "healthcare", "Annual health check-up", "Checkup", None, d,
            f"Height {h} cm, weight {round(h * h / 10000 * rng.uniform(14.5, 20.5), 1)} kg. Vision "
            f"{rng.choice(['6/6 both eyes', '6/6 both eyes', '6/6 both eyes', '6/9 left eye - refer to optometrist'])}. "
            f"Dental: {rng.choice(['healthy', 'healthy', 'two cavities - dentist advised'])}.", ctx.principal)
        if r["ci"] in (0, 5) and rng.random() < 0.85:     # Nursery booster; Td at age 10 (Class 5)
            d = _day_in(ctx, r, date(y, 9, 1), date(y, 10, 15), rng)
            add(r, "healthcare", "DPT booster" if r["ci"] == 0 else "Td vaccination", "Vaccination", None, d,
                "Given at the school health camp with parental consent.", ctx.principal)
        if first_year[r["id"]] == r["year"] and ctx.rng(f"allergy:{r['id']}").random() < 0.07:
            cat, title, note = ctx.rng(f"allergy-kind:{r['id']}").choice(ALLERGIES)
            add(r, "healthcare", title, cat, None, next_school_day(r["from"]) if not is_school_day(r["from"])
                else r["from"], note, ctx.principal)
        for k in range(rng.choices([0, 0, 1, 1, 2, 3], k=1)[0]):
            what, title, note, cat = rng.choice(INFIRMARY)
            add(r, "medical", title, cat if what == "Illness" else "Injury" if cat == "First Aid" and rng.random() < 0.5
                else cat, None, _day_in(ctx, r, yr.start, yr.end, rng), note, ctx.principal)
        if rng.random() < 0.32:
            add(r, "behaviour", rng.choice(POSITIVE), "Positive", rng.choice([2, 3, 5]),
                _day_in(ctx, r, yr.start, yr.end, rng), "Noted by the class teacher.")
        if rng.random() < 0.08:
            add(r, "behaviour", rng.choice(CONCERN), "Concern", 0, _day_in(ctx, r, yr.start, yr.end, rng),
                "Discussed with the student; parents informed in the diary.")
        if r["ci"] >= 6 and rng.random() < 0.05:
            cat, title, pts = rng.choice(DISCIPLINE)
            d = _day_in(ctx, r, yr.start, yr.end, rng)
            add(r, "discipline", title, cat, pts, d, "Parents met the class teacher." if cat != "Minor"
                else "Warned; parents informed.")
            if d and rng.random() < 0.6:
                add(r, "discipline", f"{title} - resolved", "Resolved", 0, _day_in(ctx, r, d + timedelta(days=7),
                    d + timedelta(days=40), rng), "No repeat since; closed by the class teacher.")
        if r["ci"] >= 3 and rng.random() < 0.45:
            cat, club = rng.choice(CLUBS)
            add(r, "activity", club, cat, None, _day_in(ctx, r, date(y, 6, 10), date(y, 6, 30), rng),
                f"Joined for {r['year']}.")
        # Achievements on the school's own days.
        for name, day, _desc in FUNCTIONS.get(r["year"], []):
            if r["from"] <= day <= r["to"] and day <= ctx.today:
                if name.startswith("Annual Sports Day") and r["ci"] >= 3 and rng.random() < 0.1:
                    add(r, "achievement", f"{rng.choice(['First', 'Second', 'Third'])} place in the "
                        f"{rng.choice(['100 m sprint', 'relay', 'long jump', 'shot put', 'sack race'])} at Sports Day",
                        "Sports", None, day, f"{name}.")
                if name.startswith("Annual Day") and rng.random() < 0.12:
                    add(r, "achievement", rng.choice(["Lead role in the Annual Day play", "Annual Day dance performance",
                                                      "Compered the Annual Day programme"]), "Cultural", None, day,
                        f"{name}.")
                if name.startswith("Science Exhibition") and r["ci"] >= 8 and rng.random() < 0.06:
                    add(r, "achievement", "Best project at the Science Exhibition", "Academic", None, day,
                        f"{name}.")
                if name.startswith("Investiture") and r["ci"] >= 11 and rng.random() < 0.08:
                    add(r, "achievement", rng.choice(["House captain", "School pupil leader", "Sports captain",
                                                      "Cultural secretary"]), "Leadership", None, day,
                        f"Took office at the {name}.")
        if r["ci"] >= 4 and rng.random() < 0.05:
            what = rng.choice(OLYMPIADS)
            add(r, "achievement", f"{rng.choice(['Gold medal', 'Merit certificate', 'Zonal rank'])} in the {what}",
                "Academic" if "Olympiad" in what else "Other", None, _day_in(ctx, r, date(y, 11, 1), date(y + 1, 2, 20), rng),
                f"{what} {y}-{(y + 1) % 100:02d}.")
    drop_stale(ctx, "student_records", [r[0] for r in rows], "true", ())
    put_many(ctx, "student_records", ["id", "student_id", "kind", "title", "category", "points", "occurred_on", "note",
                                      "recorded_by", "created_at", "updated_at"], rows)
    ctx.count("student records", len(rows))


# ── leave ──────────────────────────────────────────────────────────────────────
SICK = ["Fever", "Viral fever, doctor advised rest", "Cold and cough", "Stomach infection", "Chickenpox",
        "Dental surgery", "Eye infection (conjunctivitis)"]
FAMILY = ["Cousin's wedding in Mysuru", "Family function in the native place", "Travelling to see grandparents",
          "Grandmother unwell, visiting her in Chennai", "Religious ceremony at home", "Family trip during the long weekend"]


def leave(ctx: Ctx, roster: list[dict], people: dict) -> None:
    placements = {}
    for r in roster:
        placements.setdefault(r["id"], []).append(r)
    absent: dict = {}
    for stu, d in ctx.all("""SELECT person_id, date FROM attendance WHERE school_id=%s AND person_type='student'
                               AND status='absent' ORDER BY person_id, date""", (ctx.school,)):
        absent.setdefault(stu, []).append(d)
    # Months the register covers: there, leave follows the absences; elsewhere
    # (no register yet for that month) it falls on random school days.
    covered = {(y, m) for y, m in ctx.all("""SELECT DISTINCT extract(year FROM date)::int, extract(month FROM date)::int
                                              FROM attendance WHERE school_id=%s AND person_type='student'""",
                                           (ctx.school,))}
    streaks = []                                    # (student, from, to)
    if absent:
        for stu, days in absent.items():
            run_ = [days[0]]
            for d in days[1:]:
                if next_school_day(run_[-1] + timedelta(days=1)) == d:
                    run_.append(d)
                else:
                    streaks.append((stu, run_[0], run_[-1]))
                    run_ = [d]
            streaks.append((stu, run_[0], run_[-1]))
    for r in roster:
        rng = ctx.rng(f"leave-fallback:{r['id']}:{r['year']}")
        for _ in range(rng.choices([0, 1, 1, 2, 3], k=1)[0]):
            d = _day_in(ctx, r, ctx.year(r["year"]).start, ctx.year(r["year"]).end, rng)
            if d and (d.year, d.month) not in covered:
                end = d
                for _k in range(rng.choice([0, 0, 1, 2])):
                    nxt = next_school_day(end + timedelta(days=1))
                    if nxt <= r["to"] and (nxt.year, nxt.month) not in covered:
                        end = nxt
                streaks.append((r["id"], d, end))
    rows, taken = [], {}
    for stu, d_from, d_to in sorted(set(streaks), key=lambda t: (str(t[0]), t[1])):
        if stu not in placements or d_from <= taken.get(stu, date.min):
            continue                                    # unknown pupil, or overlaps a request already made
        taken[stu] = d_to
        rng = ctx.rng(f"leave:{stu}:{d_from}")
        n = (d_to - d_from).days + 1
        # Families write in for most long absences and few single days; most of
        # the register's odd absent days go unexplained, as they do in a real school.
        if n > 30 or rng.random() > (0.55 if n >= 3 else 0.3 if n == 2 else 0.12):
            continue                                    # nobody wrote in
        kind = "sick" if (n >= 2 and rng.random() < 0.75) or rng.random() < 0.55 else rng.choice(["family", "casual",
                                                                                                   "other"])
        rows.append(_leave_row(ctx, people, stu, kind, d_from, d_to, rng))
    # A few requests for days still to come.
    current = [r for r in roster if r["is_current"] and r["status"] == "active"]
    frng = ctx.rng("leave:future")
    for i, r in enumerate(frng.sample(current, min(max(9, len(current) // 40), len(current)))):
        d = next_school_day(ctx.today + timedelta(days=frng.randint(2, 18)))
        end = d if frng.random() < 0.6 else next_school_day(d + timedelta(days=1))
        rows.append(_leave_row(ctx, people, r["id"], frng.choice(["family", "family", "casual", "other"]), d, end,
                               ctx.rng(f"leave:{r['id']}:{d}")))
    drop_stale(ctx, "student_leave_requests", [r[0] for r in rows], "true", ())
    put_many(ctx, "student_leave_requests", ["id", "student_id", "requested_by", "requested_by_name", "leave_type",
                                             "from_date", "to_date", "days", "reason", "status", "decided_by",
                                             "decided_at", "created_at", "updated_at"], rows)
    ctx.count("leave requests", len(rows))
    ctx.count("pending leave", sum(1 for r in rows if r[9] == "pending"))


def _leave_row(ctx, people, stu, kind, d_from, d_to, rng) -> tuple:
    g = people["guardian"].get(stu) or {}
    user = g.get("user")
    reason = rng.choice(SICK) if kind == "sick" else rng.choice(FAMILY) if kind == "family" else \
        rng.choice(["Not well enough to come in", "Appointment at the passport office", "Taking part in a state-level "
                    "chess tournament"]) if kind == "other" else rng.choice(["Personal work", "Urgent work at home"])
    asked = d_from - timedelta(days=0 if kind == "sick" else rng.randint(2, 7))
    asked_at = ctx.at(asked, 7, rng.randint(5, 50)) if kind == "sick" else ctx.at(asked, 20, rng.randint(0, 59))
    if d_from > ctx.today:
        asked = min(asked, ctx.today - timedelta(days=1))
        asked_at = ctx.at(asked, 19, rng.randint(0, 59))
        status = "pending" if rng.random() < 0.7 else "approved"
    else:
        status = "rejected" if kind in ("casual", "other") and rng.random() < 0.12 else "approved"
    decided_at = None if status == "pending" else min(asked_at + timedelta(hours=rng.randint(2, 20)),
                                                       max(asked_at, ctx.at(ctx.today - timedelta(days=1), 21)))
    return (sid("leave", stu, d_from), stu, user, None if user else g.get("name") or "Parent", kind, d_from, d_to,
            (d_to - d_from).days + 1, reason, status, None if status == "pending" else ctx.principal, decided_at,
            asked_at, decided_at or asked_at)


# ── certificates ───────────────────────────────────────────────────────────────
BONAFIDE = ["Passport application", "Opening a bank account", "Scholarship application", "Aadhaar update",
            "Parent's company medical insurance"]


def certificates(ctx: Ctx, roster: list[dict], people: dict) -> None:
    last = {}
    for r in roster:
        last[r["id"]] = r
    certs = []                                      # (request, issued or None, status, type, r, note)
    for stu, r in last.items():
        if r["student_status"] == "active":
            continue
        rng = ctx.rng(f"cert-leaver:{stu}")
        yr = ctx.year(r["year"])
        left = r["left_on"] or (yr.end + timedelta(days=1))
        if r["student_status"] == "graduated":
            # After the board results in May; the office works through the vacation.
            issued = _office_day(date(yr.y + 1, 5, 20) + timedelta(days=rng.randint(0, 30)))
        else:
            issued = _office_day(left + timedelta(days=rng.randint(0, 6)))
        issued = min(issued, ctx.today)
        request = issued - timedelta(days=rng.randint(1, 5))
        certs.append((request, issued, "issued", "transfer", r))
        to_pu = r["class"] == "Class 10"
        if r["student_status"] == "graduated" or to_pu:
            certs.append((request, issued, "issued", "character", r))
        if r["student_status"] == "graduated" and rng.random() < 0.3:
            certs.append((request, issued + timedelta(days=rng.randint(0, 9)), "issued", "migration", r))
    for r in roster:
        rng = ctx.rng(f"cert-ask:{r['id']}:{r['year']}")
        yr = ctx.year(r["year"])
        for kind, p in (("bonafide", 0.07), ("study", 0.025), ("fee", 0.06 if r["ci"] >= 3 else 0.03)):
            if rng.random() >= p:
                continue
            lo, hi = (date(yr.y + 1, 1, 6), date(yr.y + 1, 3, 20)) if kind == "fee" else (yr.start, yr.end)
            d = _day_in(ctx, r, lo, hi, rng)
            if d is None:
                continue
            issued = next_school_day(d + timedelta(days=rng.randint(1, 3)))
            status = "verified" if rng.random() < 0.15 else "issued"
            if issued >= ctx.today:
                issued, status = None, "pending"
            elif rng.random() < 0.03:
                issued, status = None, "rejected"
            certs.append((d, issued, status, kind, r))
    certs.sort(key=lambda c: (c[0], c[4]["adm"], c[3]))
    tc, cert = Series("TC"), Series("CERT")
    rows = []
    for request, issued, status, kind, r in certs:
        no = (tc if kind == "transfer" else cert).next(request)
        rows.append((sid("certificate", r["id"], kind, request), no, r["id"], f"{r['first']} {r['last']}".strip(),
                     r["adm"], f"{r['class']} - {r['letter']}", kind, request, issued, status,
                     people["principal_name"] if status in ("issued", "verified") else None,
                     ctx.at(request, 11, 15), ctx.at(issued or request, 15, 30)))
    ids = [r[0] for r in rows]
    drop_stale(ctx, "certificates", ids, "issued_document_id IS NULL", ())
    free_numbers(ctx, "certificates", "certificate_no", ids)
    put_many(ctx, "certificates", ["id", "certificate_no", "student_id", "student_name", "adm_no", "class_section",
                                   "cert_type", "request_date", "issued_date", "status", "approved_by", "created_at",
                                   "updated_at"], rows)
    numbering(ctx, "transfer_certificate", "TC", tc.issued)
    numbering(ctx, "certificate", "CERT", cert.issued)
    ctx.count("certificates", len(rows))
    ctx.count("transfer certificates", sum(1 for r in rows if r[6] == "transfer"))


def _past(ctx: Ctx, d: date) -> date:
    """No later than yesterday: the seed may run early on the day it calls today."""
    return min(d, ctx.today - timedelta(days=1))


def _office_day(d: date) -> date:
    """The office is open Monday to Saturday, vacations included, but not on a public holiday."""
    from school_calendar import HOLIDAYS
    shut = {h[1] for hs in HOLIDAYS.values() for h in hs if h[2] is None and h[3] == "Public Holiday"}
    while d.weekday() == 6 or d in shut:
        d += timedelta(days=1)
    return d


# ── parent-teacher meetings ────────────────────────────────────────────────────
# (title, first day of the PTM week) per session; the week after each exam's results.
PTM_WEEKS = {
    "2024-25": [("Term 1 progress review", date(2024, 7, 22)), ("Half-yearly results discussion", date(2024, 10, 21)),
                ("Term 2 progress review", date(2025, 1, 20)), ("Annual results and next year", date(2025, 3, 17))],
    "2025-26": [("Term 1 progress review", date(2025, 7, 21)), ("Half-yearly results discussion", date(2025, 10, 27)),
                ("Term 2 progress review", date(2026, 1, 19)), ("Annual results and next year", date(2026, 3, 16))],
    "2026-27": [("Term 1 progress review", date(2026, 7, 20)), ("Half-yearly results discussion", date(2026, 12, 7))],
}
OUTCOMES = {
    "academic": ["Agreed on a weekly reading plan at home", "Extra practice sheets in Mathematics for four weeks",
                 "Doing well; keep up the revision routine", "Will attend the remedial class on Wednesdays",
                 "Parents to check the diary daily for homework"],
    "behaviour": ["Seat changed; teacher to send a weekly note home", "Counsellor session arranged",
                  "Improvement seen since last month; continue"],
    "attendance": ["Parents to send a note for every absence", "Medical certificate submitted for the long absence"],
}
CANCEL = ["Parent travelling for work", "Teacher on medical leave that day", "Parent asked to reschedule",
          "School closed for rain"]


def meetings(ctx: Ctx, roster: list[dict], people: dict) -> None:
    rows, feedback = [], []
    demo_kids = {stu for stu, g in people["guardian"].items() if g.get("user") == people["demo_parent"]}
    for r in roster:
        weeks = PTM_WEEKS.get(r["year"], [])
        t = people["teacher"].get(r["section_id"])
        g = people["guardian"].get(r["id"])
        if not t or not g:
            continue
        for wi, (title, monday) in enumerate(weeks):
            rng = ctx.rng(f"ptm:{r['id']}:{r['year']}:{wi}")
            days = [d for d in school_days(monday, monday + timedelta(days=4)) if r["from"] <= d <= r["to"]
                    or (d > ctx.today and r["is_current"] and r["status"] == "active")]
            if not days or not (r["id"] in demo_kids or rng.random() < 0.16):
                continue
            d = rng.choice(days)
            slot = rng.randint(0, 9)                     # 15-minute slots, 11:15 to 13:30
            at = ctx.at(d, 11 + (15 + slot * 15) // 60, (15 + slot * 15) % 60)
            mtype = rng.choices(["academic", "behaviour", "attendance"], [80, 12, 8])[0]
            mode = rng.choices(["in_person", "phone"], [88, 12])[0]
            upcoming = d >= ctx.today
            if upcoming:
                status = "requested" if rng.random() < 0.12 else "scheduled"
            else:
                status = "cancelled" if rng.random() < 0.07 else "completed"
            outcome = rng.choice(OUTCOMES[mtype]) if status == "completed" else None
            mid = sid("ptm", r["id"], r["year"], wi)
            rows.append((mid, t[0], r["id"], g["id"], r["section_id"], g["name"], f"{r['first']} {r['last']}".strip(),
                         title, mtype, at, 15, mode, f"{r['class']} {r['letter']} classroom" if mode == "in_person"
                         else None, {"academic": "Marks, homework and what to work on at home",
                                     "behaviour": "Conduct in class and with classmates",
                                     "attendance": "Absences this term"}[mtype],
                         status, "Parent attended with the student." if status == "completed" and rng.random() < 0.5
                         else None, outcome, rng.choice(CANCEL) if status == "cancelled" else None,
                         at + timedelta(minutes=15) if status == "completed" else None,
                         g["user"] if status == "requested" and g["user"] else (t[2] or ctx.principal),
                         ctx.at(_past(ctx, monday - timedelta(days=rng.randint(7, 12))), 16),
                         at if not upcoming else ctx.at(_past(ctx, monday - timedelta(days=6)), 16, 30)))
            if status == "completed" and rng.random() < 0.3:
                stars = rng.choices([5, 4, 3, 2], [45, 38, 13, 4])[0]
                comment = {5: "Very helpful, the teacher knew exactly where my child stands.",
                           4: "Useful meeting, would like a little more time.",
                           3: "Fine, but we waited 20 minutes past our slot.",
                           2: "Too short to discuss everything."}[stars]
                feedback.append((mid, g["name"], t[1], stars, comment, at + timedelta(hours=rng.randint(2, 30))))
    drop_stale(ctx, "ptm_meetings", [r[0] for r in rows], "true", ())
    put_many(ctx, "ptm_meetings", ["id", "teacher_id", "student_id", "guardian_id", "section_id", "parent_name",
                                   "student_name", "title", "meeting_type", "scheduled_at", "duration_mins", "mode",
                                   "location", "topic", "status", "notes", "outcome", "cancelled_reason",
                                   "completed_at", "created_by", "created_at", "updated_at"], rows)
    for mid, parent, teacher, stars, comment, when in feedback:
        ctx.record("ptm-feedback", {"meeting": str(mid)}, {"parent": parent, "teacher": teacher, "rating": stars,
                                                           "comment": comment},
                   created=min(when, ctx.at(ctx.today - timedelta(days=1), 20)))
    ctx.count("PTM meetings", len(rows))
    ctx.count("PTM upcoming", sum(1 for r in rows if r[14] in ("scheduled", "requested")))
    ctx.count("PTM feedback", len(feedback))
