"""QA fixtures for the Admission & Enquiry + Student module cases (group D).

Creates, idempotently (re-running never duplicates or touches non-QA rows):

* Two QA classes with sections, so promotion / bulk update / roll re-sequencing
  can be exercised without moving Green Valley's real students:
    - ``QA-Grade 1`` (level 101) → section ``A`` with four students whose names
      sort A…Z (roll 1..4) — the roll-number auto-assign fixture;
    - ``QA-Grade 2`` (level 102) → sections ``A`` (three students) and ``B``
      (created empty — it is the target the promotion cases promote INTO, so a
      fresh box can prove students actually moved).
* The three ``QA-Grade 2 / A`` students carry hostel + transport profile data
  (``hostelName``/``hostelRoom``, ``transportRoute``/``busNo``) and a real
  transport assignment on the route ``QA-Route Admission`` (two stops), so the
  Hostel / Transport reports have something to list and filter.
* One QA student with a provisioned-style login (``profile.loginEmail`` /
  ``initialPassword``) for the credentials view.
* Six ``QA-`` admission enquiries with distinct names / phones / sources /
  stages spread over dates, for the enquiry search + filter case.
* A separate empty school ``QA-Empty Roster School`` (slug ``qa-empty-roster``)
  with principal ``qa.principal.empty@example.com`` / ``skolar123`` — the
  "school with no students" for the roster empty-state case. It is its own
  login, so the Green Valley principal's single-school sign-in is untouched.
"""
from __future__ import annotations

import json
import os
import sys

import psycopg

_LIB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "libs", "py-common")
if _LIB not in sys.path:
    sys.path.insert(0, _LIB)
from skolar_common.security import hash_password  # noqa: E402

PASSWORD = "skolar123"
EMPTY_SCHOOL_SLUG = "qa-empty-roster"
EMPTY_SCHOOL_NAME = "QA-Empty Roster School"
EMPTY_PRINCIPAL_EMAIL = "qa.principal.empty@example.com"

ROUTE_NAME = "QA-Route Admission"
ROUTE_STOPS = [
    {"name": "QA-Stop Lakeview", "time": "07:20"},
    {"name": "QA-Stop Market", "time": "07:35"},
    {"name": "School", "time": "08:00"},
]

# (class name, level, [section names])
CLASSES = [
    ("QA-Grade 1", 101, ["A"]),
    ("QA-Grade 2", 102, ["A", "B"]),
]

# admission_no, first, last, gender, dob, roll, class, section, profile
STUDENTS = [
    ("QA-ADM-101", "QA-Anand", "Rao", "male", "2015-04-10", "1", "QA-Grade 1", "A",
     {"contact": "9811100001", "parent": "QA-Suresh Rao", "fatherName": "QA-Suresh Rao", "email": "qa.anand@example.com",
      "loginEmail": "qa.anand@example.com", "username": "qa.anand@example.com", "initialPassword": "QA-Temp#2026"}),
    ("QA-ADM-102", "QA-Divya", "Nair", "female", "2015-06-22", "2", "QA-Grade 1", "A",
     {"contact": "9811100002", "parent": "QA-Mohan Nair", "fatherName": "QA-Mohan Nair"}),
    ("QA-ADM-103", "QA-Priya", "Menon", "female", "2015-01-15", "3", "QA-Grade 1", "A",
     {"contact": "9811100003", "parent": "QA-Ravi Menon", "fatherName": "QA-Ravi Menon"}),
    ("QA-ADM-104", "QA-Zara", "Khan", "female", "2015-09-30", "4", "QA-Grade 1", "A",
     {"contact": "9811100004", "parent": "QA-Imran Khan", "fatherName": "QA-Imran Khan"}),
    ("QA-ADM-201", "QA-Kabir", "Singh", "male", "2014-03-05", "1", "QA-Grade 2", "A",
     {"contact": "9811100005", "parent": "QA-Harpreet Singh", "fatherName": "QA-Harpreet Singh", "motherName": "QA-Simran Singh",
      "hostelRequired": "Yes", "hostelName": "QA-Hostel Block A", "hostelRoom": "H-101",
      "transportRequired": "Yes", "transportRoute": ROUTE_NAME, "busNo": "QA-BUS-7", "session": "2025-26", "category": "General"}),
    ("QA-ADM-202", "QA-Meera", "Joshi", "female", "2014-07-19", "2", "QA-Grade 2", "A",
     {"contact": "9811100006", "parent": "QA-Nitin Joshi", "fatherName": "QA-Nitin Joshi", "motherName": "QA-Asha Joshi",
      "hostelRequired": "Yes", "hostelName": "QA-Hostel Block B", "hostelRoom": "H-204",
      "transportRequired": "Yes", "transportRoute": ROUTE_NAME, "busNo": "QA-BUS-7", "session": "2025-26", "category": "OBC"}),
    ("QA-ADM-203", "QA-Rohan", "Verma", "male", "2014-11-02", "3", "QA-Grade 2", "A",
     {"contact": "9811100007", "parent": "QA-Deepak Verma", "fatherName": "QA-Deepak Verma", "motherName": "QA-Pooja Verma",
      "hostelRequired": "No", "transportRequired": "No", "session": "2025-26", "category": "General"}),
]

# student admission_no -> stop name (only transport students)
ASSIGNMENTS = {"QA-ADM-201": "QA-Stop Lakeview", "QA-ADM-202": "QA-Stop Market"}

# application_no, applicant, parent, phone, email, class, source, stage, days_ago, notes
ENQUIRIES = [
    ("QA-ENQ-001", "QA-Aarav Kapoor", "QA-Vikram Kapoor", "9822200001", "qa.aarav@example.com", "Class 1", "website", "enquiry", 1,
     "QA enquiry · Assigned: Front Office · Follow-up: 2026-09-20 10:00"),
    ("QA-ENQ-002", "QA-Ishita Bose", "QA-Arjun Bose", "9822200002", "qa.ishita@example.com", "Class 2", "walk_in", "enquiry", 3,
     "QA enquiry · Assigned: Principal"),
    ("QA-ENQ-003", "QA-Neel Sharma", "QA-Rakesh Sharma", "9822200003", "qa.neel@example.com", "Class 3", "referral", "application", 10,
     "QA enquiry · Assigned: Admissions Desk"),
    ("QA-ENQ-004", "QA-Tara Iyer", "QA-Ganesh Iyer", "9822200004", "qa.tara@example.com", "Class 1", "campaign", "interview", 20,
     "QA enquiry"),
    ("QA-ENQ-005", "QA-Yash Patel", "QA-Kiran Patel", "9822200005", "qa.yash@example.com", "Class 4", "walk_in", "offer", 35,
     "QA enquiry"),
    ("QA-ENQ-006", "QA-Sana Ali", "QA-Faisal Ali", "9822200006", "qa.sana@example.com", "Class 5", "other", "enquiry", 60,
     "QA enquiry · qualified, ready to convert"),
]


def _upsert_user(cur: psycopg.Cursor, email: str, full_name: str) -> str:
    cur.execute(
        """
        INSERT INTO users (email, hashed_password, full_name, is_active, is_verified, is_superadmin, auth_provider)
        VALUES (%s, %s, %s, true, true, false, 'local')
        ON CONFLICT (email) DO UPDATE
            SET hashed_password = EXCLUDED.hashed_password, full_name = EXCLUDED.full_name,
                is_active = true, is_verified = true
        RETURNING id
        """,
        (email, hash_password(PASSWORD), full_name),
    )
    return str(cur.fetchone()[0])


def _ensure_membership(cur: psycopg.Cursor, user_id: str, school_id: str, role: str) -> None:
    cur.execute(
        """
        INSERT INTO memberships (user_id, school_id, role, status)
        VALUES (%s, %s, %s, 'active')
        ON CONFLICT (user_id, school_id, role) DO UPDATE SET status = 'active'
        """,
        (user_id, school_id, role),
    )


def _ensure_class(cur: psycopg.Cursor, school_id: str, name: str, level: int) -> str:
    cur.execute("SELECT id FROM classes WHERE school_id = %s AND name = %s", (school_id, name))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO classes (school_id, name, level) VALUES (%s, %s, %s) RETURNING id",
        (school_id, name, level),
    )
    return str(cur.fetchone()[0])


def _ensure_section(cur: psycopg.Cursor, school_id: str, class_id: str, name: str) -> str:
    cur.execute("SELECT id FROM sections WHERE school_id = %s AND class_id = %s AND name = %s", (school_id, class_id, name))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO sections (school_id, class_id, name, capacity) VALUES (%s, %s, %s, 40) RETURNING id",
        (school_id, class_id, name),
    )
    return str(cur.fetchone()[0])


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        # --- QA classes + sections ------------------------------------------
        section_ids: dict[tuple[str, str], str] = {}
        for cname, level, secs in CLASSES:
            cid = _ensure_class(cur, school_id, cname, level)
            for s in secs:
                section_ids[(cname, s)] = _ensure_section(cur, school_id, cid, s)

        # --- QA students (only inserted when missing; a previous promotion run
        #     may legitimately have moved them, so never reset section/roll) ---
        student_ids: dict[str, str] = {}
        for adm, first, last, gender, dob, roll, cname, sname, profile in STUDENTS:
            cur.execute("SELECT id FROM students WHERE school_id = %s AND admission_no = %s", (school_id, adm))
            row = cur.fetchone()
            if row:
                student_ids[adm] = str(row[0])
                continue
            cur.execute(
                """
                INSERT INTO students (school_id, admission_no, first_name, last_name, gender, date_of_birth,
                                      roll_no, section_id, status, profile)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'active', %s::jsonb)
                RETURNING id
                """,
                (school_id, adm, first, last, gender, dob, roll, section_ids[(cname, sname)], json.dumps(profile)),
            )
            student_ids[adm] = str(cur.fetchone()[0])

        # --- transport route + assignments ---------------------------------
        cur.execute("SELECT id FROM transport_routes WHERE school_id = %s AND name = %s", (school_id, ROUTE_NAME))
        row = cur.fetchone()
        if row:
            route_id = str(row[0])
        else:
            cur.execute(
                """
                INSERT INTO transport_routes (school_id, name, vehicle_no, driver_name, driver_phone, stops, fare, is_active)
                VALUES (%s, %s, 'QA-BUS-7', 'QA-Driver Ramesh', '9811100099', %s::jsonb, 1200, true)
                RETURNING id
                """,
                (school_id, ROUTE_NAME, json.dumps(ROUTE_STOPS)),
            )
            route_id = str(cur.fetchone()[0])
        for adm, stop in ASSIGNMENTS.items():
            sid = student_ids[adm]
            cur.execute("SELECT id FROM transport_assignments WHERE school_id = %s AND student_id = %s", (school_id, sid))
            if cur.fetchone():
                continue
            cur.execute(
                "INSERT INTO transport_assignments (school_id, student_id, route_id, stop_name) VALUES (%s, %s, %s, %s)",
                (school_id, sid, route_id, stop),
            )

        # --- QA enquiries ----------------------------------------------------
        for app_no, name, parent, phone, email, cls, source, stage, days_ago, notes in ENQUIRIES:
            cur.execute(
                "SELECT id FROM admission_applications WHERE school_id = %s AND application_no = %s",
                (school_id, app_no),
            )
            if cur.fetchone():
                continue
            cur.execute(
                """
                INSERT INTO admission_applications
                    (school_id, application_no, academic_year, applicant_name, class_applied, parent_name, phone, email,
                     source, stage, notes, created_at, updated_at)
                VALUES (%s, %s, '2025-26', %s, %s, %s, %s, %s, %s, %s, %s,
                        now() - (%s || ' days')::interval, now() - (%s || ' days')::interval)
                """,
                (school_id, app_no, name, cls, parent, phone, email, source, stage, notes, days_ago, days_ago),
            )

        # --- empty school + its own principal --------------------------------
        cur.execute("SELECT id FROM schools WHERE slug = %s", (EMPTY_SCHOOL_SLUG,))
        row = cur.fetchone()
        if row:
            empty_id = str(row[0])
        else:
            cur.execute(
                "INSERT INTO schools (name, slug, status, plan) VALUES (%s, %s, 'active', 'basic') RETURNING id",
                (EMPTY_SCHOOL_NAME, EMPTY_SCHOOL_SLUG),
            )
            empty_id = str(cur.fetchone()[0])
        uid = _upsert_user(cur, EMPTY_PRINCIPAL_EMAIL, "QA Empty-Roster Principal")
        _ensure_membership(cur, uid, empty_id, "principal")
