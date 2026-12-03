"""The rest of the teaching record: syllabus and its progress, class notes and
lesson plans, online quizzes, lecture logs, the daily diary, teacher ratings and
the Saturday revision classes.

Scope is the current session for everything that is a live working tool
(syllabus progress, diary, lecture topics, quizzes, ratings): those screens read
by the pupil's *current* section (online_exams.py:518-545, diary.py:318-360,
student_ratings unique on a term with no session), so last year's would be
reachable only by the office. Course notes and lesson plans are this session's
uploads. The syllabus itself is the NCERT chapter list (s30_syllabus.py).
"""
from __future__ import annotations

import base64
from datetime import date, datetime, time, timedelta

import school_calendar as cal
from demo import SUBJECT_NAME
from s30_model import Model
from s30_syllabus import chapters

TEACHING_START = (6, 1)          # syllabus runs June to February
TEACHING_END = (2, 15)


# ── a tiny real PDF, so a downloaded note opens ──────────────────────────────────
def _pdf(title: str, lines: list[str]) -> bytes:
    def esc(s: str) -> str:
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    text = ["BT", "/F1 18 Tf", "56 780 Td", f"({esc(title)}) Tj", "/F1 11 Tf", "0 -28 Td"]
    for ln in lines:
        text += [f"({esc(ln)}) Tj", "0 -16 Td"]
    text.append("ET")
    stream = "\n".join(text).encode("latin-1", "replace")
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
            b"/Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = bytearray(b"%PDF-1.4\n"), []
    for i, o in enumerate(objs, start=1):
        offs.append(len(out))
        out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for o in offs:
        out += f"{o:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def _progress_share(ctx, yr) -> float:
    start = date(yr.y, *TEACHING_START)
    end = date(yr.y + 1, *TEACHING_END)
    return max(0.0, min(1.0, (ctx.today - start).days / (end - start).days))


def run(m: Model) -> None:
    ctx = m.ctx
    yr = ctx.current
    cur_secs = {k: v for k, v in m.by_year[yr.name].items()}
    _syllabus(m, yr)
    _materials(m, yr, cur_secs)
    _quizzes(m, yr, cur_secs)
    _lecture_topics(m, yr, cur_secs)
    _diary(m, yr, cur_secs)
    _ratings(m, yr, cur_secs)
    _online_classes(m, yr, cur_secs)


def _units(cname: str, code: str) -> list[str]:
    return chapters(cname, code)


def _syllabus(m: Model, yr) -> None:
    ctx = m.ctx
    share = _progress_share(ctx, yr)
    start = date(yr.y, *TEACHING_START)
    created = ctx.at(date(2024, 3, 27), 12)
    classes = sorted({k[0] for k in m.by_year[yr.name]})
    for cname in classes:
        codes = {c for (cn, l), s in m.by_year[yr.name].items() if cn == cname for c in m.subjects_of(s["id"])}
        for code in sorted(codes):
            units = _units(cname, code)
            if not units:
                continue
            done = int(len(units) * share)
            span = (ctx.today - start).days
            for i, unit in enumerate(units):
                label = f"Unit {i + 1}: {unit}"
                ctx.record("syllabus", {"class_name": cname, "subject": SUBJECT_NAME[code], "unit": label},
                           {"description": f"NCERT {SUBJECT_NAME[code]}, {cname} - chapter {i + 1}."}, created=created)
                status = "Completed" if i < done else ("In Progress" if i == done else "Planned")
                data = {"status": status}
                if status == "Completed":
                    on = cal.prev_school_day(start + timedelta(days=int(span * (i + 1) / max(done, 1))) - timedelta(days=1))
                    data["completed_on"] = min(on, ctx.today).isoformat()
                    data["remarks"] = "Worksheet and chapter test done."
                ctx.record("syllabus-progress", {"class_name": cname, "subject": SUBJECT_NAME[code], "unit": label},
                           data, created=ctx.at(start, 10))
                ctx.count("syllabus units", 1)


def _in_progress(ctx, yr, cname: str, code: str) -> tuple[int, list[str]]:
    units = _units(cname, code)
    return int(len(units) * _progress_share(ctx, yr)), units


def _materials(m: Model, yr, secs) -> None:
    ctx = m.ctx
    for (cname, letter), s in sorted(secs.items()):
        if m.sections[s["id"]]["stage"] == "pre_primary":
            continue
        for code in m.subjects_of(s["id"]):
            done, units = _in_progress(ctx, yr, cname, code)
            if not units:
                continue
            teacher = m.teaching.get((s["id"], code))
            user = m.user_of(teacher)
            for i in range(max(0, done - 2), min(done + 1, len(units))):
                unit = units[i]
                d = cal.prev_school_day(date(yr.y, 6, 5) + timedelta(days=int(i * 18)))
                d = min(d, ctx.today)
                title = f"{unit} - chapter notes"
                body = _pdf(f"{SUBJECT_NAME[code]} - {cname}", [
                    f"Chapter {i + 1}: {unit}", "", "Key points", "1. Read the chapter once before class.",
                    "2. Underline new terms and write their meanings.", "3. Solve the in-text questions.",
                    "4. Practise the end-of-chapter exercises in your notebook.", "",
                    f"Green Valley School - {yr.name}"])
                ctx.upsert_by("course_materials", {"school_id": ctx.school, "section_id": s["id"],
                                                   "subject_id": m.subject[code], "title": title}, {
                    "file_name": f"{SUBJECT_NAME[code].replace(' ', '_')}_Ch{i + 1}_notes.pdf",
                    "file_type": "application/pdf", "file_size": len(body),
                    "file_data": base64.b64encode(body).decode(), "uploaded_by": user or ctx.principal,
                    "category": "note", "visible_to_students": True,
                    "description": f"Notes for chapter {i + 1}, {unit}.", "created_at": ctx.at(d, 16, 10)})
                ctx.count("class notes", 1)
                if user:                                   # lesson plans are a teacher's own uploads
                    plan = _pdf(f"Lesson plan - {unit}", [
                        f"Class: {cname} {letter}    Subject: {SUBJECT_NAME[code]}", "Periods: 6",
                        "Learning outcomes: explain the main ideas of the chapter and apply them to problems.",
                        "Method: discussion, demonstration, worksheet, peer check.",
                        "Assessment: exit ticket each period; chapter test at the end."])
                    ctx.upsert_by("course_materials", {"school_id": ctx.school, "section_id": s["id"],
                                                       "subject_id": m.subject[code], "title": f"Lesson plan - {unit}"}, {
                        "file_name": f"LessonPlan_{cname.replace(' ', '')}{letter}_Ch{i + 1}.pdf",
                        "file_type": "application/pdf", "file_size": len(plan),
                        "file_data": base64.b64encode(plan).decode(), "uploaded_by": user,
                        "category": "lesson_plan", "visible_to_students": False,
                        "description": f"Plan for chapter {i + 1}.", "created_at": ctx.at(d - timedelta(days=3), 18, 5)})
                    ctx.count("lesson plans", 1)


# ── quizzes ────────────────────────────────────────────────────────────────────
SCI_BANK = [
    ("Which gas do plants take in for photosynthesis?", ["Oxygen", "Carbon dioxide", "Nitrogen", "Hydrogen"], 1),
    ("The SI unit of force is", ["Joule", "Newton", "Watt", "Pascal"], 1),
    ("Which part of the cell is called its powerhouse?", ["Nucleus", "Ribosome", "Mitochondria", "Golgi body"], 2),
    ("The pH of pure water at 25 °C is", ["5", "7", "9", "14"], 1),
    ("Which of these is a non-metal?", ["Iron", "Copper", "Sulphur", "Zinc"], 2),
    ("Sound travels fastest through", ["Air", "Water", "Steel", "Vacuum"], 2),
    ("Which vitamin does the skin make in sunlight?", ["Vitamin A", "Vitamin B12", "Vitamin C", "Vitamin D"], 3),
    ("The chemical formula of common salt is", ["NaCl", "KCl", "CaCO3", "NaOH"], 0),
    ("A short-sighted eye is corrected with a", ["Convex lens", "Concave lens", "Cylindrical lens", "Plane mirror"], 1),
    ("The unit of electric current is the", ["Volt", "Ohm", "Ampere", "Coulomb"], 2),
    ("Which blood cells fight infection?", ["Red blood cells", "White blood cells", "Platelets", "Plasma"], 1),
    ("Rusting of iron needs", ["Only water", "Only air", "Air and water", "Neither"], 2),
    ("Which planet is called the Red Planet?", ["Venus", "Mars", "Jupiter", "Saturn"], 1),
    ("The atomic number of carbon is", ["4", "6", "8", "12"], 1),
    ("Which of these is a renewable source of energy?", ["Coal", "Petroleum", "Solar", "Natural gas"], 2),
    ("A solid turning straight into vapour is called", ["Evaporation", "Sublimation", "Condensation", "Melting"], 1),
]
PHY_BANK = [
    ("The dimensional formula of force is", ["[MLT^-2]", "[ML^2T^-2]", "[MLT^-1]", "[ML^-1T^-2]"], 0),
    ("The SI unit of electric field is", ["N/C", "C/N", "V m", "J/C"], 0),
    ("Work done by a centripetal force over one revolution is", ["Positive", "Negative", "Zero", "Infinite"], 2),
    ("Acceleration due to gravity at the centre of the Earth is", ["g", "2g", "g/2", "Zero"], 3),
    ("The unit of capacitance is the", ["Henry", "Farad", "Tesla", "Weber"], 1),
    ("Escape velocity from the Earth is about", ["7.9 km/s", "11.2 km/s", "3.0 km/s", "25 km/s"], 1),
    ("A body moving in a circle at constant speed has", ["Zero acceleration", "Constant velocity",
                                                          "Changing velocity", "No force on it"], 2),
    ("Ohm's law relates", ["Voltage and current", "Power and current", "Resistance and power", "Charge and time"], 0),
    ("The slope of a velocity-time graph gives", ["Displacement", "Acceleration", "Speed", "Jerk"], 1),
    ("Kinetic energy depends on", ["Mass only", "Velocity only", "Mass and velocity", "Height"], 2),
]
ACC_BANK = [
    ("The accounting equation is", ["Assets = Liabilities + Capital", "Assets = Capital - Liabilities",
                                    "Capital = Assets + Liabilities", "Liabilities = Assets + Capital"], 0),
    ("Goodwill is", ["A current asset", "A fictitious asset", "An intangible asset", "A liability"], 2),
    ("Depreciation is charged on", ["Fixed assets", "Current assets", "Liabilities", "Capital"], 0),
    ("A trial balance checks", ["Arithmetical accuracy", "Net profit", "Cash balance", "Closing stock"], 0),
    ("Drawings are deducted from", ["Capital", "Sales", "Purchases", "Creditors"], 0),
    ("Interest on capital in a partnership is", ["An appropriation of profit", "A charge against profit",
                                                 "A liability", "An asset"], 0),
    ("A bank reconciliation statement is prepared by", ["The bank", "The account holder", "The auditor",
                                                        "The government"], 1),
    ("Outstanding expenses are shown as", ["An asset", "A liability", "Income", "Capital"], 1),
    ("Which account has a debit balance?", ["Sales", "Capital", "Purchases", "Creditors"], 2),
    ("The ratio in which old partners give up their share is the", ["Gaining ratio", "Sacrificing ratio",
                                                                    "New ratio", "Capital ratio"], 1),
]


def _maths_q(rng, level: int):
    kind = rng.randrange(6)
    if kind == 0:
        a, b = rng.randint(12, 48), rng.randint(2, 9)
        ans, q = a * b, f"What is {a} x {b}?"
    elif kind == 1:
        a, b = rng.randint(2, 9), rng.randint(5, 40)
        x = rng.randint(2, 12)
        ans, q = x, f"Solve for x: {a}x + {b} = {a * x + b}"
    elif kind == 2:
        p, n = rng.choice([10, 20, 25, 40, 50]), rng.choice([80, 120, 160, 240, 360])
        ans, q = p * n // 100, f"What is {p}% of {n}?"
    elif kind == 3:
        l, w = rng.randint(6, 25), rng.randint(3, 15)
        ans, q = l * w, f"Area of a rectangle {l} cm by {w} cm (in sq cm)?"
    elif kind == 4:
        a, d, n = rng.randint(2, 9), rng.randint(2, 7), rng.randint(8, 15)
        ans, q = a + (n - 1) * d, f"The {n}th term of the AP {a}, {a + d}, {a + 2 * d}, ... is"
    else:
        n = rng.randint(11, 25)
        ans, q = n, f"The square root of {n * n} is"
    opts = {ans}
    while len(opts) < 4:
        opts.add(ans + rng.choice([-3, -2, -1, 1, 2, 3, 5, 10]) * (1 if ans < 50 else 2))
    opts = sorted(opts, key=lambda _: rng.random())
    return q, [str(o) for o in opts], opts.index(ans)


def _quizzes(m: Model, yr, secs) -> None:
    ctx = m.ctx
    plan = [date(yr.y, 7, 24), date(yr.y, 8, 21), date(yr.y, 10, 29), date(yr.y, 11, 19), date(yr.y, 12, 3)]
    attempts = []
    quiz_ids: set = set()
    for (cname, letter), s in sorted(secs.items()):
        level = m.sections[s["id"]]["level"]
        if level < 6:
            continue
        senior = level >= 11
        for i, d in enumerate(plan):
            d = cal.next_school_day(d)
            if senior:
                code = ("PHY" if letter == "A" else "ACC") if i % 2 == 0 else "MATH"
            else:
                code = "MATH" if i % 2 == 0 else "SCI"
            teacher = m.teaching.get((s["id"], code))
            rng = ctx.rng(f"quiz:{s['id']}:{i}")
            if code == "MATH":
                qs = [_maths_q(rng, level) for _ in range(10)]
            else:
                bank = {"SCI": SCI_BANK, "PHY": PHY_BANK, "ACC": ACC_BANK}[code]
                qs = rng.sample(bank, 10)
            at = datetime.combine(d, time(11, 40), tzinfo=ctx.at(d).tzinfo)
            future = d > ctx.today
            roster = m.roster(s["id"], min(d, ctx.today))
            title = f"{SUBJECT_NAME[code]} Quiz {i + 1}"
            eid = ctx.upsert_by("online_exams", {"school_id": ctx.school, "section_id": s["id"], "title": title}, {
                "subject_id": m.subject[code], "teacher_id": teacher, "exam_type": "quiz", "scheduled_at": at,
                "duration_mins": 20, "total_marks": 10, "pass_marks": 4, "num_questions": len(qs),
                "total_students": len(roster), "status": "scheduled" if future else "completed",
                "instructions": "Ten questions, one mark each. No negative marking.",
                "created_at": ctx.at(d - timedelta(days=5), 17)})
            quiz_ids.add(eid)
            qids = []
            for pos, (text, options, correct) in enumerate(qs):
                qids.append(ctx.upsert_by("exam_questions", {"school_id": ctx.school, "exam_id": eid, "position": pos}, {
                    "text": text, "options": options, "correct_index": correct, "marks": 1,
                    "created_at": ctx.at(d - timedelta(days=5), 17)}))
            ctx.cur.execute("DELETE FROM exam_questions WHERE exam_id=%s AND position >= %s", (eid, len(qs)))
            n_sub = 0
            if not future:
                for e in roster:
                    if m.attendance.get(e.student_id, {}).get(d) == "absent":
                        continue
                    if rng.random() > 0.7 + 0.25 * m.diligence(e.student_id):
                        continue
                    p = max(0.25, min(0.97, 0.66 + 0.14 * m.ability(e.student_id) + 0.08 * m.strength(e.student_id, code)))
                    answers, score = {}, 0
                    for qid, (_t, options, correct) in zip(qids, qs):
                        pick = correct if rng.random() < p else rng.choice([j for j in range(4) if j != correct])
                        answers[str(qid)] = pick
                        score += 1 if pick == correct else 0
                    start = at + timedelta(minutes=rng.randint(0, 4))
                    attempts.append((ctx.school, eid, e.student_id, "submitted", score, len(qs), answers, start,
                                     start + timedelta(minutes=rng.randint(9, 19)), start))
                    n_sub += 1
            ctx.cur.execute("UPDATE online_exams SET participants=%s WHERE id=%s", (n_sub, eid))
            ctx.count("online quizzes", 1)
    n = ctx.bulk("exam_attempts", ["school_id", "exam_id", "student_id", "status", "score", "max_score", "answers",
                                   "started_at", "submitted_at", "created_at"], attempts,
                 conflict="(exam_id, student_id)", update=["status", "score", "max_score", "answers", "started_at",
                                                            "submitted_at", "created_at"])
    ctx.count("quiz attempts", n)
    from s30_model import drop_unwritten
    ctx.count("stale quiz attempts removed",
              drop_unwritten(ctx, "exam_attempts", "exam_id", sorted({a[1] for a in attempts} | quiz_ids),
                             [(a[1], a[2]) for a in attempts]))


def _lecture_topics(m: Model, yr, secs) -> None:
    ctx = m.ctx
    days = [d for d in cal.school_days(ctx.today - timedelta(days=21), ctx.today)][-10:]
    for (cname, letter), s in sorted(secs.items()):
        if m.sections[s["id"]]["level"] < 9:
            continue
        for d in days:
            for code in m.subjects_of(s["id"])[:5]:
                done, units = _in_progress(ctx, yr, cname, code)
                if not units:
                    continue
                unit = units[min(done, len(units) - 1)]
                part = ctx.rng(f"lt:{s['id']}:{code}:{d}").choice(
                    ["introduction", "worked examples", "exercise discussion", "doubt clearing", "revision"])
                teacher = m.teaching.get((s["id"], code))
                ctx.record("lecture-topics", {"date": d.isoformat(), "klass": f"{cname} - {letter}",
                                              "subject": SUBJECT_NAME[code]},
                           {"topic": f"{unit} - {part}", "teacher": m.staff[teacher]["name"] if teacher else ""},
                           created=ctx.at(d, 15, 20), created_by=m.user_of(teacher))
                ctx.count("lecture topics", 1)


def _diary(m: Model, yr, secs) -> None:
    ctx = m.ctx
    days = cal.school_days(ctx.today - timedelta(days=30), ctx.today)
    lines = ["Complete today's homework and bring the notebook tomorrow.",
             "Revise the chapter taught today; a short oral test tomorrow.",
             "Carry your library book for the library period.",
             "PT period tomorrow - come in sports uniform and white shoes.",
             "Unit Test 2 this week - revise as per the datesheet.",
             "Bring an old newspaper and glue for the art activity.",
             "Parents are requested to sign the test paper and return it."]
    for (cname, letter), s in sorted(secs.items()):
        recipients = ctx.one("""SELECT count(DISTINCT u) FROM (
                SELECT st.user_id u FROM students st WHERE st.section_id=%s AND st.user_id IS NOT NULL
                UNION SELECT g.user_id FROM students st JOIN student_guardians sg ON sg.student_id=st.id
                       JOIN guardians g ON g.id=sg.guardian_id WHERE st.section_id=%s AND g.user_id IS NOT NULL) x""",
                             (s["id"], s["id"]))
        ct_user = ctx.one("SELECT st.user_id FROM sections se JOIN staff st ON st.id=se.class_teacher_id WHERE se.id=%s",
                          (s["id"],))
        for d in days:
            rng = ctx.rng(f"diary:{s['id']}:{d}")
            text = " ".join(rng.sample(lines, 2))
            ctx.record("comm-daily-diary", {"sectionId": str(s["id"]), "date": d.isoformat()}, {
                "session": yr.name, "className": cname, "sectionName": letter, "classId": str(s["class_id"]),
                "diary": text, "delivered": recipients}, created=ctx.at(d, 14, 45), created_by=ct_user)
            ctx.count("diary entries", 1)


def _ratings(m: Model, yr, secs) -> None:
    ctx = m.ctx
    rows = []
    remark = {5: "Excellent", 4: "Very good", 3: "Good", 2: "Needs to improve", 1: "Needs support"}
    for (cname, letter), s in sorted(secs.items()):
        taught = {m.teaching.get((s["id"], c)) for c in m.subjects_of(s["id"])}
        for teacher in sorted((t for t in taught if t and m.user_of(t)), key=str):
            d = cal.prev_school_day(date(yr.y, 10, 9))
            for e in m.roster(s["id"], d):
                for cat in ("academics", "behaviour"):
                    z = m.ability(e.student_id) if cat == "academics" else (m.diligence(e.student_id) - 0.5) * 3
                    r = max(1, min(5, round(3.4 + 0.9 * z + ctx.rng(f"rate:{teacher}:{e.student_id}:{cat}").gauss(0, 0.5))))
                    rows.append((ctx.school, e.student_id, m.user_of(teacher), m.staff[teacher]["name"], cat, r,
                                 "Term 1", remark[r], ctx.at(d, 16, 0)))
    n = ctx.bulk("student_ratings", ["school_id", "student_id", "rated_by", "rated_by_name", "category", "rating",
                                     "term", "remark", "created_at"], rows,
                 conflict="(student_id, rated_by, category, term)", update=["rated_by_name", "rating", "remark", "created_at"])
    ctx.count("student ratings", n)


def _online_classes(m: Model, yr, secs) -> None:
    """Saturday revision classes for the board classes, held online in October and November."""
    ctx = m.ctx
    saturdays = [d for d in (date(yr.y, 10, 24) + timedelta(days=7 * i) for i in range(5)) if d <= ctx.today]
    for (cname, letter), s in sorted(secs.items()):
        if cname not in ("Class 10", "Class 12"):
            continue
        codes = ["MATH", "SCI"] if cname == "Class 10" else (["PHY", "CHEM"] if letter == "A" else ["ACC", "ECO"])
        for i, d in enumerate(saturdays):
            code = codes[i % 2]
            teacher = m.teaching.get((s["id"], code))
            st = m.staff.get(teacher, {})
            start = ctx.at(d, 10, 0)
            oid = ctx.upsert_by("online_classes", {"school_id": ctx.school, "section_id": s["id"], "class_date": d,
                                                   "subject_id": m.subject[code]}, {
                "title": f"{SUBJECT_NAME[code]} revision - {cname} {letter}", "academic_year_id": yr.id,
                "class_id": s["class_id"], "teacher_id": teacher, "session_name": yr.name, "class_name": cname,
                "section_name": letter, "subject_name": SUBJECT_NAME[code], "teacher_name": st.get("name", ""),
                "start_time": time(10, 0), "end_time": time(11, 0), "platform": "classroom", "status": "ended",
                "started_at": start + timedelta(minutes=2), "ended_at": start + timedelta(minutes=58),
                "created_by": m.user_of(teacher) or ctx.principal, "created_at": ctx.at(d - timedelta(days=3), 17)})
            ctx.count("online classes", 1)
            # Only pupils with a sign-in can have joined; the demo student is one of them.
            for user, sid_, name in ctx.all("""SELECT user_id, id, first_name || coalesce(' '||last_name,'') FROM students
                                               WHERE section_id=%s AND user_id IS NOT NULL""", (s["id"],)):
                ctx.cur.execute("""
                    INSERT INTO online_class_attendees (school_id, online_class_id, user_id, role, student_id, name,
                        first_joined_at, last_joined_at, last_left_at, seconds, joins, in_room, created_at)
                    VALUES (%s,%s,%s,'student',%s,%s,%s,%s,%s,%s,1,false,%s)
                    ON CONFLICT (online_class_id, user_id) DO UPDATE SET seconds=EXCLUDED.seconds""",
                    (ctx.school, oid, user, sid_, name, start + timedelta(minutes=3), start + timedelta(minutes=3),
                     start + timedelta(minutes=57), 54 * 60, start + timedelta(minutes=3)))
