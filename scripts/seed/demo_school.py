#!/usr/bin/env python
"""The demo school, Green Valley School: the current session's shape.

Builds the skeleton of the session in progress, against the schema as it is today:

  session      the academic year containing today (April-March), the only current one
  structure    Nursery to Class 12 in that session, two or three sections each,
               school-wide subjects, teaching and support staff, four houses
  students     20-36 per section (section_size), each with an enrollment in the session (class,
               section, roll, house)
  teaching     a Monday-Friday timetable that never puts one teacher in two rooms
               (Classes 11-12 by stream: A Science, B Commerce), and the teaching
               assignments it implies (who teaches what, where)
  logins       the demo teacher, parent and student accounts linked to real rows:
               the teacher teaches, the parent has two children, the student is one

Everything with a date on it - attendance, exams and marks, homework, fees,
payroll, leave, admissions, transport, library, notices - and the families and
profiles, for this session and the two before it, is scripts/seed/history
(run after this one; seed_all.sh runs both).

Run after seed_login_accounts.py, which creates the school and the accounts. As
the database superuser: the app role is held back by row-level security.

    DATABASE_URL=postgresql://<superuser>@<host>:<port>/skolar python scripts/seed/demo_school.py

Idempotent: every row is keyed on a real unique index or on a natural key this
script owns (an admission number, an invoice number, an exam name in a class),
and re-running updates in place. Nothing is deleted, so it is safe on a database
that already has payments, refunds or other schools in it. Deterministic: all
randomness comes from a fixed seed.
"""
from __future__ import annotations

import os
import random
import sys
from datetime import date, time, timedelta

import psycopg
from psycopg.types.json import Jsonb

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "history"))
from people_data import MEN as ADULT_MEN, WOMEN as ADULT_WOMEN  # noqa: E402 - grown-ups' names for staff
import target  # noqa: E402 - which school, and the test logins' password (history/target.py)

SCHOOL_SLUG = target.SCHOOL_SLUG
PRINCIPAL_EMAIL = target.PRINCIPAL_EMAIL
# Pupils per section: a full CBSE section is 30-40 (capacity 40); the early
# years are smaller, and the Commerce stream thinner than Science.
def section_size(class_name: str, letter: str) -> int:
    import zlib
    wobble = zlib.crc32(f"{class_name}/{letter}".encode()) % 7          # 0..6, stable per section
    if class_name in ("Nursery", "LKG", "UKG"):
        return 20 + wobble
    if class_name in ("Class 11", "Class 12"):
        return (24 if letter == "B" else 30) + wobble
    return 28 + wobble

RNG = random.Random(20261022)


def session_of(today: date) -> tuple[str, date, date]:
    """The academic session containing `today`: April to March, named "2026-27"."""
    y = today.year if today.month >= 4 else today.year - 1
    return f"{y}-{(y + 1) % 100:02d}", date(y, 4, 1), date(y + 1, 3, 31)


# ── the class ladder: (name, level, admission code, typical age) ─────────────
# level is the grade (the API allows 0..20), so the pre-primary years share 0.
CLASSES = [("Nursery", 0, "NUR", 3), ("LKG", 0, "LKG", 4), ("UKG", 0, "UKG", 5)] + [
    (f"Class {n}", n, f"C{n:02d}", n + 5) for n in range(1, 13)
]
THREE_SECTIONS = {"Class 1", "Class 2", "Class 5", "Class 8", "Class 9", "Class 10"}


def birth_date(year: int, month: int, day: int) -> date:
    """A child of the class's age on 1 June (Karnataka's cut-off: six by 1 June for
    Class 1): born June-December of the year before, or January-May of ``year``."""
    return date(year if month <= 5 else year - 1, month, day)


def stage_of(level: int) -> str:
    if level < 1:
        return "pre_primary"
    if level <= 5:
        return "primary"
    if level <= 8:
        return "middle"
    if level <= 10:
        return "secondary"
    return "senior"


STAGE_LABEL = {"pre_primary": "Pre-Primary", "primary": "Primary", "middle": "Middle",
               "secondary": "Secondary", "senior": "Senior Secondary"}

SUBJECTS = [
    ("MATH", "Mathematics"), ("SCI", "Science"), ("ENG", "English"), ("HIN", "Hindi"),
    ("SST", "Social Science"), ("EVS", "Environmental Studies"), ("COMP", "Computer Science"),
    ("ART", "Art & Craft"), ("MUS", "Music & Rhymes"), ("PE", "Physical Education"),
    ("SANS", "Sanskrit"), ("PHY", "Physics"), ("CHEM", "Chemistry"), ("BIO", "Biology"),
    ("ECO", "Economics"), ("ACC", "Accountancy"), ("BST", "Business Studies"),
]
SUBJECT_NAME = dict(SUBJECTS)

STAGE_SUBJECTS = {
    "pre_primary": ["ENG", "HIN", "MATH", "EVS", "ART", "MUS", "PE"],
    "primary": ["ENG", "HIN", "MATH", "EVS", "COMP", "ART", "PE"],
    "middle": ["ENG", "HIN", "MATH", "SCI", "SST", "SANS", "COMP", "PE"],
    "secondary": ["ENG", "HIN", "MATH", "SCI", "SST", "COMP", "PE"],
    "senior": ["ENG", "PHY", "CHEM", "BIO", "MATH", "COMP", "ECO", "ACC", "BST"],
}
# Classes 11-12 study by stream: section A is Science, section B Commerce.
STREAM_SUBJECTS = {"A": ["ENG", "PHY", "CHEM", "MATH", "BIO", "COMP", "PE"],
                   "B": ["ENG", "ACC", "BST", "ECO", "MATH", "COMP", "PE"]}


def section_subjects(stage: str, letter: str) -> list[str]:
    """The subjects a section is timetabled for."""
    if stage == "senior":
        return STREAM_SUBJECTS.get(letter, STREAM_SUBJECTS["A"])
    return STAGE_SUBJECTS[stage]
# Written papers per stage; pre-primary is not examined.
EXAMINED = {
    "primary": ["ENG", "HIN", "MATH", "EVS"],
    "middle": ["ENG", "HIN", "MATH", "SCI", "SST"],
    "secondary": ["ENG", "HIN", "MATH", "SCI", "SST"],
    "senior": ["ENG", "PHY", "CHEM", "MATH"],
}
TERM_FEE = {"pre_primary": 8000, "primary": 12000, "middle": 15000,
            "secondary": 18000, "senior": 22000}

BOYS = """Aarav Vihaan Aditya Arjun Kabir Reyansh Ishaan Ayaan Krishna Rudra Shaurya
Atharv Advik Dhruv Kartik Nikhil Rohan Siddharth Yash Aryan Devansh Harsh Manav Neel
Om Parth Rishab Sarthak Tanish Varun Aniket Chirag Gaurav Hitesh Jatin Lakshya Mohit
Naveen Pranav Raghav Samar Tushar Ujjwal Vivaan Abhinav Bhavesh Darsh Eshan Farhan""".split()
GIRLS = """Diya Ananya Ishita Aadhya Saanvi Myra Aarohi Anika Kiara Navya Pihu Riya Sara
Tara Vanya Zara Bhavya Charvi Esha Gauri Hansika Ira Jiya Kavya Lavanya Meera Nitya
Oviya Prisha Rhea Shreya Trisha Urvi Vaishnavi Yamini Aditi Bhoomi Chhavi Devika Ekta
Garima Hetal Inaya Janvi Khushi Lipika Mahika Nandini Pallavi""".split()
SURNAMES = """Sharma Patel Singh Nair Reddy Verma Iyer Menon Gupta Joshi Kulkarni Desai
Chauhan Rao Bhatt Kapoor Malhotra Chopra Bose Ghosh Banerjee Mukherjee Pillai Naidu
Shetty Hegde Bhandari Rathore Sethi Trivedi Mishra Pandey Tiwari Dubey Saxena Agarwal
Jain Shah Mehta Thakur Yadav Rawat Negi Bisht Dutta Sen Roy Das Kaur""".split()

# (subject, teachers). Sized so the staggered timetable below can staff every
# period without double-booking anyone.
FACULTY = [
    ("MATH", 6), ("SCI", 4), ("ENG", 6), ("HIN", 5), ("SST", 3), ("EVS", 3),
    ("COMP", 5), ("ART", 3), ("MUS", 2), ("PE", 5), ("SANS", 2), ("PHY", 2),
    ("CHEM", 2), ("BIO", 2), ("ECO", 2), ("ACC", 2), ("BST", 2),
]
# A post can be filled by a teacher of another subject than the one it was opened
# for: the school needs ten Maths and nine English teachers but only two Commerce
# sections' worth of Accountancy. These take the subject named (EMP numbers kept, so
# the history seed's joiners and replacements still line up).
SUBJECT_OF = {"EMP-029": "MATH", "EMP-031": "ENG", "EMP-037": "ENG", "EMP-041": "HIN", "EMP-042": "EVS",
              "EMP-044": "HIN", "EMP-045": "MATH", "EMP-048": "EVS", "EMP-050": "MATH", "EMP-054": "MATH",
              "EMP-056": "ENG"}
# Named staff, linked to the demo logins (seed_login_accounts.py). EMP-001/002 have
# their own sign-ins; the principal portal shows initialPassword under the key icon
# in Employee Search, so it must be the password those accounts really have.
NAMED_STAFF = {
    "EMP-001": ("Meera", "Iyer", "Senior Teacher — Mathematics", "meera.iyer@greenvalley.edu", target.login_password("skolar123")),
    "EMP-002": ("Rohit", "Menon", "Teacher — Science", "rohit.menon@greenvalley.edu", target.login_password("Maple@9042")),
    "EMP-003": ("Kavitha", "Raman", "Teacher — Mathematics", "teacher@demo.skolarbot.com", None),
}
SUPPORT_ROLES = [
    ("Vice Principal", 1), ("Academic Coordinator", 2), ("Administrative Officer", 1),
    ("Accountant", 2), ("Front Office Executive", 2), ("Librarian", 1), ("Lab Assistant", 3),
    ("School Nurse", 1), ("Counsellor", 1), ("IT Administrator", 1),
    ("Transport In-charge", 1), ("Bus Driver", 3), ("Security Guard", 3),
]
# Housekeeping and maintenance, numbered from EMP-201 so the support roles above
# (EMP-101..) and the history seed's former staff keep their numbers.
UPKEEP_ROLES = [("Housekeeping Staff", 6), ("Ayah", 4), ("Office Assistant", 2), ("Electrician", 1), ("Gardener", 1)]
MEN_ROLES = {"Bus Driver", "Security Guard", "Electrician", "Gardener"}
HOUSES = [("Aravalli", "#e11d48"), ("Nilgiri", "#2563eb"), ("Shivalik", "#16a34a"), ("Vindhya", "#f59e0b")]

# Eight periods with lunch fifth; period N always starts at the same time, so a
# teacher's (day, start) is the clash key, as in the timetable module.
BELL = [(time(8, 0), time(8, 40)), (time(8, 45), time(9, 25)), (time(9, 30), time(10, 10)),
        (time(10, 15), time(10, 55)), (time(11, 0), time(11, 30)), (time(11, 35), time(12, 15)),
        (time(12, 20), time(13, 0)), (time(13, 5), time(13, 45))]
LUNCH = 5

# The demo parent's two children and the demo student logins: classes 1-12, so
# Skolar AI's tutor (Classes 1-12) has a class to teach them.
PARENT_CHILDREN = [("Class 8", "A", 1), ("Class 5", "A", 1)]
STUDENT_LOGINS = {"student@demo.skolarbot.com": ("Class 8", "A", 1),
                  "student@greenvalley.edu": ("Class 10", "A", 2)}
PARENT_EMAIL = "parent@demo.skolarbot.com"



# ── timetable ─────────────────────────────────────────────────────────────────

PERIODS = {   # periods a week per subject, by stage (35 teaching periods: 7 a day, 5 days)
    "pre_primary": {"ENG": 7, "HIN": 4, "MATH": 7, "EVS": 6, "ART": 4, "MUS": 4, "PE": 3},
    "primary":     {"ENG": 7, "HIN": 6, "MATH": 8, "EVS": 6, "COMP": 2, "ART": 3, "PE": 3},
    "middle":      {"ENG": 6, "HIN": 4, "MATH": 7, "SCI": 6, "SST": 5, "SANS": 3, "COMP": 2, "PE": 2},
    "secondary":   {"ENG": 6, "HIN": 4, "MATH": 8, "SCI": 7, "SST": 6, "COMP": 2, "PE": 2},
    "A":           {"ENG": 5, "PHY": 7, "CHEM": 7, "MATH": 7, "BIO": 6, "COMP": 1, "PE": 2},
    "B":           {"ENG": 5, "ACC": 7, "BST": 7, "ECO": 7, "MATH": 5, "COMP": 2, "PE": 2},
}
# Who may take a subject besides its own teachers (a Sanskrit teacher takes Hindi, a
# Physics PGT takes Class 6-10 Science...). Own-subject teachers are preferred.
ALSO = {"HIN": ["SANS"], "SANS": ["HIN"], "EVS": ["SCI"], "SCI": ["PHY", "CHEM", "BIO"], "SST": ["ECO"],
        "MUS": ["ART"], "ACC": ["BST"], "BST": ["ACC"]}
CAP = 32          # periods a week at most: three free periods for corrections and cover


def quota(sec) -> dict:
    return PERIODS[sec["name"] if sec["stage"] == "senior" else sec["stage"]]


def allot(sections, teachers):
    """teachers: [(emp, code)] -> {(section id, code): emp}, load {emp: periods}"""
    by_code = {}
    for emp, code in teachers:
        by_code.setdefault(code, []).append(emp)
    load = {emp: 0 for emp, _ in teachers}
    pairs = [(sec, code, q) for sec in sections for code, q in quota(sec).items()]
    # Scarce subjects first, big blocks first, so the fallbacks are still free.
    pairs.sort(key=lambda p: (len(by_code.get(p[1], [])) + sum(len(by_code.get(c, [])) for c in ALSO.get(p[1], [])),
                              -p[2], p[0]["level"], p[0]["name"], p[1]))
    out = {}
    for sec, code, q in pairs:
        own = by_code.get(code, [])
        others = [e for c in ALSO.get(code, []) for e in by_code.get(c, [])]
        cands = [(load[e] + (0 if e in own else 6), e) for e in own + others if load[e] + q <= CAP]
        if not cands:
            cands = [(load[e], e) for e in own + others]
        _, emp = min(cands)
        out[(sec["id"], code)] = emp
        load[emp] += q
    return out, load


def place(sections, allotment, rng: random.Random, days=5, per_day=7):
    """{(section id, day, slot): code} with no teacher in two rooms at once."""
    busy = set()
    grid = {}
    for sec in sections:
        q = quota(sec)
        cap_day = {c: -(-n // days) for c, n in q.items()}      # spread: at most ceil(n/5) a day
        left = dict(q)
        cells = [(d, s) for d in range(days) for s in range(per_day)]
        mine = {}
        for d, s in cells:
            today = [mine.get((d, x)) for x in range(per_day)]
            opts = [c for c, n in left.items() if n > 0 and (allotment[(sec["id"], c)], d, s) not in busy
                    and today.count(c) < cap_day[c]]
            if not opts:
                opts = [c for c, n in left.items() if n > 0 and (allotment[(sec["id"], c)], d, s) not in busy]
            if not opts:
                # swap with an earlier cell of this section
                done = False
                need = [c for c, n in left.items() if n > 0]
                for (d2, s2), c2 in list(mine.items()):
                    t2 = allotment[(sec["id"], c2)]
                    if (t2, d, s) in busy:
                        continue
                    for c in need:
                        t = allotment[(sec["id"], c)]
                        if (t, d2, s2) not in busy or t == t2:
                            busy.discard((t2, d2, s2)); busy.add((t2, d, s)); mine[(d, s)] = c2
                            busy.add((t, d2, s2)); mine[(d2, s2)] = c; left[c] -= 1
                            done = True
                            break
                    if done:
                        break
                if not done:
                    raise RuntimeError(f"cannot place {sec['class']} {sec['name']} day {d} slot {s}")
                continue
            top = max(left[c] for c in opts)
            c = rng.choice(sorted(c for c in opts if left[c] >= top - 1))
            mine[(d, s)] = c
            left[c] -= 1
            busy.add((allotment[(sec["id"], c)], d, s))
        grid.update({(sec["id"], d, s): c for (d, s), c in mine.items()})
    return grid

class Seeder:
    def __init__(self, cur: psycopg.Cursor, today: date):
        self.cur, self.today = cur, today
        self.used_names: set[tuple[str, str]] = set()
        self.counts: dict[str, int] = {}

    def one(self, sql: str, args: tuple = ()):
        row = self.cur.execute(sql, args).fetchone()
        return row[0] if row else None

    def user_id(self, email: str):
        return self.one("SELECT id FROM users WHERE email=%s", (email,))

    def pick_name(self, pool: list[str]) -> tuple[str, str]:
        for _ in range(500):
            name = (RNG.choice(pool), RNG.choice(SURNAMES))
            if name not in self.used_names:
                self.used_names.add(name)
                return name
        return (RNG.choice(pool), RNG.choice(SURNAMES))

    def upsert_by(self, table: str, key: dict, values: dict) -> object:
        """Update the row matching `key` (a natural key with no unique index), or insert it."""
        where = " AND ".join(f"{k} = %s" for k in key)
        found = self.one(f"SELECT id FROM {table} WHERE {where} LIMIT 1", tuple(key.values()))
        if found is not None:
            if values:
                sets = ", ".join(f"{k} = %s" for k in values)
                self.cur.execute(f"UPDATE {table} SET {sets} WHERE id = %s", (*values.values(), found))
            return found
        cols = {**key, **values}
        names, marks = ", ".join(cols), ", ".join(["%s"] * len(cols))
        return self.one(f"INSERT INTO {table} ({names}) VALUES ({marks}) RETURNING id", tuple(cols.values()))

    # ── the run ────────────────────────────────────────────────────────────────
    def run(self) -> None:
        cur = self.cur
        self.school = self.one("SELECT id FROM schools WHERE slug=%s", (SCHOOL_SLUG,))
        if self.school is None:
            sys.exit(f"school '{SCHOOL_SLUG}' not found — run scripts/seed/seed_login_accounts.py first")
        self.principal = self.user_id(PRINCIPAL_EMAIL)
        if self.principal is None:
            sys.exit(f"{PRINCIPAL_EMAIL} not found — run scripts/seed/seed_login_accounts.py first")
        cur.execute("UPDATE schools SET city = coalesce(city, 'Bengaluru'), "
                    "address = coalesce(address, '12 Lakeview Road, Whitefield') WHERE id=%s", (self.school,))

        self.session()
        self.structure()
        self.students()
        self.timetable()
        self.link_logins()

    def session(self) -> None:
        self.year_name, self.year_start, self.year_end = session_of(self.today)
        self.year = self.one("""
            INSERT INTO academic_years (school_id, name, start_date, end_date, is_current)
            VALUES (%s,%s,%s,%s,true)
            ON CONFLICT (school_id, name) DO UPDATE
              SET start_date=EXCLUDED.start_date, end_date=EXCLUDED.end_date, is_current=true
            RETURNING id""", (self.school, self.year_name, self.year_start, self.year_end))
        # Exactly one current session.
        self.cur.execute("UPDATE academic_years SET is_current=false WHERE school_id=%s AND id<>%s",
                         (self.school, self.year))

    def structure(self) -> None:
        cur = self.cur
        self.subject = {}
        for i, (code, name) in enumerate(SUBJECTS):
            self.subject[code] = self.one("""
                INSERT INTO subjects (school_id, name, code, sort_order) VALUES (%s,%s,%s,%s)
                ON CONFLICT (school_id, academic_year_id, class_id, code)
                  DO UPDATE SET name=EXCLUDED.name, sort_order=EXCLUDED.sort_order
                RETURNING id""", (self.school, name, code, i))

        # Classes belong to the session. A same-named class with no session (from
        # an older seed) is adopted into it rather than duplicated.
        self.klass = {}
        for name, level, _code, _age in CLASSES:
            found = self.one("""
                SELECT id FROM classes WHERE school_id=%s AND name=%s
                   AND (academic_year_id=%s OR academic_year_id IS NULL)
                 ORDER BY academic_year_id NULLS LAST LIMIT 1""", (self.school, name, self.year))
            if found:
                cur.execute("UPDATE classes SET academic_year_id=%s, level=%s WHERE id=%s",
                            (self.year, level, found))
                self.klass[name] = found
            else:
                self.klass[name] = self.one("""
                    INSERT INTO classes (school_id, name, level, academic_year_id)
                    VALUES (%s,%s,%s,%s) RETURNING id""", (self.school, name, level, self.year))

        # Staff: subject teachers, then support roles.
        self.teachers: list[tuple[str, str]] = []          # (emp, subject)
        self.staff: dict[str, object] = {}
        self.staff_name: dict[str, str] = {}
        seq = 1
        for post, count in FACULTY:
            for i in range(count):
                code = post
                emp = f"EMP-{seq:03d}"
                seq += 1
                if emp in NAMED_STAFF:
                    first, last, desig, email, initial = NAMED_STAFF[emp]
                    self.used_names.add((first, last))
                else:
                    first, last = self.pick_name(ADULT_MEN if RNG.random() < 0.4 else ADULT_WOMEN)
                    code = SUBJECT_OF.get(emp, code)
                    desig = f"{'Senior Teacher' if i == 0 and emp not in SUBJECT_OF else 'Teacher'} — {SUBJECT_NAME[code]}"
                    email, initial = f"{first.lower()}.{last.lower()}@greenvalley.edu", None
                self._staff(emp, first, last, desig, email, initial)
                self.teachers.append((emp, code))
        seq = 101
        for role, count in SUPPORT_ROLES:
            for _ in range(count):
                man = RNG.random() < 0.5 or role in MEN_ROLES
                first, last = self.pick_name(ADULT_MEN if man else ADULT_WOMEN)
                self._staff(f"EMP-{seq:03d}", first, last, role,
                            f"{first.lower()}.{last.lower()}@greenvalley.edu", None)
                seq += 1
        seq = 201
        for role, count in UPKEEP_ROLES:
            for _ in range(count):
                man = (RNG.random() < 0.3 or role in MEN_ROLES) and role != "Ayah"
                first, last = self.pick_name(ADULT_MEN if man else ADULT_WOMEN)
                self._staff(f"EMP-{seq:03d}", first, last, role,
                            f"{first.lower()}.{last.lower()}@greenvalley.edu", None)
                seq += 1
        self.by_subject: dict[str, list[str]] = {}
        for emp, code in self.teachers:
            self.by_subject.setdefault(code, []).append(emp)

        # Sections, each with its own class teacher.
        self.sections: list[dict] = []
        ct = [emp for emp, _ in self.teachers]
        for i, (cname, level, ccode, age) in enumerate(CLASSES):
            for sname in (["A", "B", "C"] if cname in THREE_SECTIONS else ["A", "B"]):
                teacher = ct[len(self.sections) % len(ct)]
                sid = self.one("""
                    INSERT INTO sections (school_id, class_id, name, capacity, class_teacher_id, room)
                    VALUES (%s,%s,%s,40,%s,%s)
                    ON CONFLICT (school_id, class_id, name)
                      DO UPDATE SET class_teacher_id=EXCLUDED.class_teacher_id, room=EXCLUDED.room
                    RETURNING id""",
                    (self.school, self.klass[cname], sname, self.staff[teacher],
                     f"{'G' if level < 6 else 'F'}-{len(self.sections) + 1:02d}"))
                self.sections.append({"id": sid, "class": cname, "class_id": self.klass[cname],
                                      "level": level, "age": age, "code": ccode, "name": sname,
                                      "stage": stage_of(level), "class_teacher": teacher})

        self.house = {}
        for name, colour in HOUSES:
            self.house[name] = self.one("""
                INSERT INTO houses (school_id, name, color, is_active) VALUES (%s,%s,%s,true)
                ON CONFLICT (school_id, name) DO UPDATE SET color=EXCLUDED.color, is_active=true
                RETURNING id""", (self.school, name, colour))

    def _staff(self, emp, first, last, desig, email, initial) -> None:
        user = self.user_id(email) if email.endswith(("@demo.skolarbot.com",)) or initial else None
        profile = {"initialPassword": initial} if initial else {}
        self.staff[emp] = self.one("""
            INSERT INTO staff (school_id, employee_no, first_name, last_name, email, phone,
                               designation, status, user_id, profile)
            VALUES (%s,%s,%s,%s,%s,%s,%s,'active',%s,%s)
            ON CONFLICT (school_id, employee_no) DO UPDATE
              SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name,
                  email=EXCLUDED.email, phone=EXCLUDED.phone, designation=EXCLUDED.designation,
                  status='active', user_id=coalesce(EXCLUDED.user_id, staff.user_id),
                  profile=staff.profile || EXCLUDED.profile
            RETURNING id""",
            (self.school, emp, first, last, email, f"98{int(emp[4:]) + 10000000:08d}", desig,
             user, Jsonb(profile)))
        self.staff_name[emp] = f"{first} {last}"

    def students(self) -> None:
        cur = self.cur
        self.roster: list[dict] = []
        houses = list(self.house.values())
        for sec in self.sections:
            birth_year = self.year_start.year - sec["age"]
            for roll in range(1, section_size(sec["class"], sec["name"]) + 1):
                adm = f"ADM-{sec['code']}-{sec['name']}-{roll:02d}"
                gender = "male" if (roll + ord(sec["name"])) % 2 == 0 else "female"
                first, last = self.pick_name(BOYS if gender == "male" else GIRLS)
                dob = birth_date(birth_year, RNG.randint(1, 12), RNG.randint(1, 28))
                sid = self.one("""
                    INSERT INTO students (school_id, admission_no, first_name, last_name, gender,
                                          date_of_birth, roll_no, section_id, academic_year_id,
                                          status, orig_admission_date)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,'active',%s)
                    ON CONFLICT (school_id, admission_no) DO UPDATE
                      SET section_id=EXCLUDED.section_id, roll_no=EXCLUDED.roll_no,
                          academic_year_id=EXCLUDED.academic_year_id, status='active',
                          date_of_birth=EXCLUDED.date_of_birth
                    RETURNING id, first_name, last_name""",
                    (self.school, adm, first, last, gender, dob, str(roll), sec["id"], self.year,
                     date(self.year_start.year - max(0, sec["level"] - 1), 4, 1)))
                row = cur.execute("SELECT first_name, last_name FROM students WHERE id=%s", (sid,)).fetchone()
                house = houses[(roll + len(self.roster)) % len(houses)]
                # One current enrollment per student, in this session.
                cur.execute("UPDATE student_enrollments SET is_current=false "
                            "WHERE school_id=%s AND student_id=%s AND academic_year_id<>%s AND is_current",
                            (self.school, sid, self.year))
                enrollment = self.one("""
                    INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id,
                        section_id, roll_no, admission_no, enrolled_on, status, house_id, is_current)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'active',%s,true)
                    ON CONFLICT (school_id, student_id, academic_year_id) DO UPDATE
                      SET class_id=EXCLUDED.class_id, section_id=EXCLUDED.section_id,
                          roll_no=EXCLUDED.roll_no, status='active', house_id=EXCLUDED.house_id,
                          is_current=true
                    RETURNING id""",
                    (self.school, sid, self.year, sec["class_id"], sec["id"], str(roll), adm,
                     self.year_start, house))
                self.roster.append({"id": sid, "adm": adm, "section": sec, "roll": roll,
                                    "first": row[0], "last": row[1] or "", "enrollment": enrollment,
                                    "gender": gender})
        # House strengths, from the enrollments just written.
        for hid in houses:
            n, male = cur.execute("""
                SELECT count(*), count(*) FILTER (WHERE s.gender='male')
                  FROM student_enrollments e JOIN students s ON s.id=e.student_id
                 WHERE e.school_id=%s AND e.academic_year_id=%s AND e.house_id=%s""",
                (self.school, self.year, hid)).fetchone()
            cur.execute("UPDATE houses SET members=%s, male=%s, female=%s, points=%s WHERE id=%s",
                        (n, male, n - male, 200 + RNG.randint(0, 300), hid))

    def timetable(self) -> None:
        """One teacher per section and subject, a fixed number of periods a week for
        each subject (PERIODS), and no teacher in two rooms at once."""
        allotment, self.teacher_load = allot(self.sections, self.teachers)
        for attempt in range(50):
            try:
                grid = place(self.sections, allotment, random.Random(f"green-valley:timetable:{attempt}"))
                break
            except RuntimeError:
                continue
        else:
            sys.exit("refusing to seed: no timetable fits the staff")
        teaching = [p for p in range(1, len(BELL) + 1) if p != LUNCH]
        rows: list[tuple] = []
        load: dict[tuple, dict[str, int]] = {}             # (section, subject) -> {emp: periods}
        for sec in self.sections:
            for day in range(5):                          # 0 = Monday
                for period, (start, end) in enumerate(BELL, start=1):
                    if period == LUNCH:
                        rows.append((sec["id"], None, None, day, period, start, end, True, "Lunch Break"))
                        continue
                    code = grid[(sec["id"], day, teaching.index(period))]
                    emp = allotment[(sec["id"], code)]
                    load.setdefault((sec["id"], code), {}).setdefault(emp, 0)
                    load[(sec["id"], code)][emp] += 1
                    rows.append((sec["id"], self.subject[code], self.staff[emp], day, period, start, end, False, None))
        # Never write a week that puts one teacher in two rooms.
        seen: dict[tuple, int] = {}
        for _sec, _sub, teacher, day, _p, start, _e, brk, _l in rows:
            if teacher and not brk:
                seen[(teacher, day, start)] = seen.get((teacher, day, start), 0) + 1
        if any(n > 1 for n in seen.values()):
            sys.exit("refusing to seed: the timetable double-books a teacher")
        self.cur.executemany("""
            INSERT INTO timetable_slots (school_id, section_id, subject_id, teacher_id, day_of_week,
                                         period_no, start_time, end_time, is_break, label)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT (section_id, day_of_week, period_no) DO UPDATE
              SET subject_id=EXCLUDED.subject_id, teacher_id=EXCLUDED.teacher_id,
                  start_time=EXCLUDED.start_time, end_time=EXCLUDED.end_time,
                  is_break=EXCLUDED.is_break, label=EXCLUDED.label""",
            [(self.school, *r) for r in rows])

        # Teaching assignments: whoever takes most of a subject's periods in a section
        # is its primary teacher; anyone else who takes some is a co-teacher.
        self.primary: dict[tuple, str] = {}
        # A subject the timetable no longer gives a section (Physics in a Commerce
        # section) ends its seed-made assignments rather than leaving them open.
        taught = {(section, self.subject[code]) for (section, code) in load}
        for aid, section, subject in self.cur.execute("""
                SELECT id, section_id, subject_id FROM teaching_assignments
                 WHERE school_id=%s AND academic_year_id=%s AND source='timetable' AND to_date IS NULL""",
                (self.school, self.year)).fetchall():
            if (section, subject) not in taught:
                self.cur.execute("UPDATE teaching_assignments SET to_date=%s WHERE id=%s",
                                 (max(self.year_start, self.today - timedelta(days=1)), aid))
        for (section, code), per in load.items():
            ranked = sorted(per.items(), key=lambda kv: (-kv[1], kv[0]))
            self.primary[(section, code)] = ranked[0][0]
            for rank, (emp, periods) in enumerate(ranked):
                role = "primary" if rank == 0 else "co-teacher"
                existing = self.one("""
                    SELECT id FROM teaching_assignments
                     WHERE section_id=%s AND subject_id=%s AND staff_id=%s AND to_date IS NULL""",
                    (section, self.subject[code], self.staff[emp]))
                if existing:
                    if role == "primary":
                        self.cur.execute("""UPDATE teaching_assignments SET role='co-teacher'
                                            WHERE section_id=%s AND subject_id=%s AND role='primary'
                                              AND to_date IS NULL AND id<>%s""",
                                         (section, self.subject[code], existing))
                    self.cur.execute("""UPDATE teaching_assignments SET role=%s, periods_per_week=%s,
                                        academic_year_id=%s WHERE id=%s""",
                                     (role, periods, self.year, existing))
                    continue
                if role == "primary":
                    # A different primary from an earlier run steps down to co-teacher.
                    self.cur.execute("""UPDATE teaching_assignments SET role='co-teacher'
                                        WHERE section_id=%s AND subject_id=%s AND role='primary'
                                          AND to_date IS NULL""", (section, self.subject[code]))
                self.cur.execute("""
                    INSERT INTO teaching_assignments (school_id, academic_year_id, section_id, subject_id,
                        staff_id, role, periods_per_week, from_date, source, created_by)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'timetable',%s)""",
                    (self.school, self.year, section, self.subject[code], self.staff[emp], role,
                     periods, self.year_start, self.principal))

        # A teacher no longer down for a section and subject (an earlier run's
        # co-teacher) is taken off it.
        keep = {(section, self.subject[code], self.staff[emp]) for (section, code), per in load.items() for emp in per}
        for aid, section, subject, staff in self.cur.execute("""
                SELECT id, section_id, subject_id, staff_id FROM teaching_assignments
                 WHERE school_id=%s AND academic_year_id=%s AND source='timetable' AND to_date IS NULL""",
                (self.school, self.year)).fetchall():
            if (section, subject, staff) not in keep:
                self.cur.execute("UPDATE teaching_assignments SET to_date=%s WHERE id=%s",
                                 (max(self.year_start, self.today - timedelta(days=1)), aid))
        self.class_teachers(load)

    def class_teachers(self, load: dict) -> None:
        """Each section's class teacher is the teacher who takes it most, one section
        each; the demo teacher logins get a class first, so their portal has one."""
        periods: dict[str, dict] = {}
        for (section, _code), per in load.items():
            for emp, n in per.items():
                periods.setdefault(emp, {}).setdefault(section, 0)
                periods[emp][section] += n
        chosen: dict = {}
        for emp in NAMED_STAFF:
            best = max(((n, sec) for sec, n in periods.get(emp, {}).items() if sec not in chosen), default=None)
            if best:
                chosen[best[1]] = emp
        used = set(chosen.values())
        for sec in sorted(self.sections, key=lambda s: (s["level"], s["class"], s["name"])):
            if sec["id"] in chosen:
                continue
            ranked = sorted(((-n, emp) for emp, secs in periods.items() for s_id, n in secs.items()
                             if s_id == sec["id"] and emp not in used))
            if ranked:
                chosen[sec["id"]] = ranked[0][1]
                used.add(ranked[0][1])
        for sec in self.sections:
            emp = chosen.get(sec["id"], sec["class_teacher"])
            sec["class_teacher"] = emp
            self.cur.execute("UPDATE sections SET class_teacher_id=%s WHERE id=%s", (self.staff[emp], sec["id"]))

    def link_logins(self) -> None:
        cur = self.cur
        find = {(st["section"]["class"], st["section"]["name"], st["roll"]): st for st in self.roster}
        for email, key in STUDENT_LOGINS.items():
            user = self.user_id(email)
            if user is None:
                continue
            # The login moves to this pupil; any other row it pointed at lets go.
            cur.execute("UPDATE students SET user_id=NULL WHERE school_id=%s AND user_id=%s AND id<>%s",
                        (self.school, user, find[key]["id"]))
            cur.execute("UPDATE students SET user_id=%s WHERE id=%s", (user, find[key]["id"]))
        # The demo parent's two children are brother and sister: one family name,
        # whichever of theirs no other pupil of the same first name already has.
        kids = [find[k] for k in PARENT_CHILDREN]
        ids = [k["id"] for k in kids]

        def clash(surname: str) -> bool:
            return any(self.one("""SELECT 1 FROM students WHERE school_id=%s AND first_name=%s AND last_name=%s
                                    AND id <> ALL(%s) LIMIT 1""", (self.school, k["first"], surname, ids))
                       for k in kids)
        family = next((k["last"] for k in kids if not clash(k["last"])), kids[0]["last"])
        cur.execute("UPDATE students SET last_name=%s WHERE id = ANY(%s) AND last_name IS DISTINCT FROM %s",
                    (family, ids, family))
        parent = self.user_id(PARENT_EMAIL)
        if parent is not None:
            gid = self.upsert_by("guardians", {"school_id": self.school, "email": PARENT_EMAIL}, {
                "user_id": parent, "first_name": "Sanjay", "last_name": family,
                "relation": "father", "phone": "9876500001"})
            for key in PARENT_CHILDREN:
                cur.execute("""
                    INSERT INTO student_guardians (school_id, student_id, guardian_id, is_primary)
                    VALUES (%s,%s,%s,true)
                    ON CONFLICT (student_id, guardian_id) DO UPDATE SET is_primary=true""",
                    (self.school, find[key]["id"], gid))
                # The demo parent is the child's primary guardian, not the seeded father.
                cur.execute("""UPDATE student_guardians SET is_primary=false
                               WHERE student_id=%s AND guardian_id<>%s""", (find[key]["id"], gid))

    def report(self) -> None:
        print(f"  {target.SCHOOL_NAME}, session {self.year_name}")
        for table in ("classes", "sections", "subjects", "staff", "students", "student_enrollments",
                      "guardians", "timetable_slots", "teaching_assignments", "attendance", "erp_exams",
                      "exam_papers", "exam_marks", "homework_tasks", "fee_items", "invoices", "payments",
                      "announcements", "leave_requests", "teacher_feedback"):
            n = self.one(f"SELECT count(*) FROM {table} WHERE school_id=%s", (self.school,))
            print(f"    {table:<22} {n}")


def main() -> int:
    target.check()
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is not set — the database superuser's URL (see scripts/seed/seed_all.sh)")
    url = url.replace("+asyncpg", "").replace("+psycopg", "")
    today = date.fromisoformat(os.environ["SEED_TODAY"]) if os.environ.get("SEED_TODAY") else date.today()
    with psycopg.connect(url, connect_timeout=15) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT set_config('app.bypass_rls', 'on', true)")
            seeder = Seeder(cur, today)
            seeder.run()
            seeder.report()
        conn.commit()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
