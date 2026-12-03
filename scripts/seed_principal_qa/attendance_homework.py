"""QA fixtures for the Attendance and Homework / Study Documents / Store Orders
cases (group F: TC-ATT-*, TC-HW-*).

Creates, idempotently (every QA row is recognisable by a ``QA-`` prefix and
re-running never duplicates or overwrites non-QA rows):

* staff attendance for the three lowest-numbered employees over the weekdays
  of 1–14 Sep 2026 (View Employee Attendance / View All Employee Attendance
  need a populated month) — ``ON CONFLICT DO NOTHING``, so real marks win;
* student attendance for the demo student's section (Aarav Sharma,
  ``student@demo.skolarbot.com``) over the weekdays of August 2026, Aarav
  absent on the 24th, none on the QA holiday — the monthly report needs a
  month with marks, an absence, a holiday and unmarked days;
* a ``QA-Holiday`` on 2026-08-03 in the holiday calendar (module_records),
  unless the school already has a holiday that day;
* class ``QA Sandbox`` (created if missing) with an EMPTY section ``QA-Empty``
  — "Mark all present" must be disabled for a roster with nobody in it;
* one Attendance → Notifications rule (Parents, Absent, Active) so marking a
  pupil absent writes a notification to the family;
* one Attendance → Settings rule ``QA-Late threshold`` = ``09:15`` that the
  Late / Early page reads;
* three device punch logs for ``QA-Main Gate Scanner``;
* three ``QA-`` store orders — one Pending, one Paid, one Delivered — so
  To Fulfill is a strict subset of All Orders and there is an order to fulfil;
* a published homework ``QA-Reading response`` for Aarav's section with a
  hand-in from Aarav and from one classmate (View & mark submissions).
"""
from __future__ import annotations

import json
from datetime import date, timedelta

import psycopg

DEMO_STUDENT_EMAIL = "student@demo.skolarbot.com"

STAFF_DAYS = [d for d in (date(2026, 9, 1) + timedelta(n) for n in range(14)) if d.weekday() < 5]
STUDENT_MONTH = (date(2026, 8, 1), date(2026, 8, 31))
QA_HOLIDAY = date(2026, 8, 3)  # a Monday with no register anywhere in the base seed
AARAV_ABSENT = date(2026, 8, 24)

SANDBOX_CLASS = "QA Sandbox"
EMPTY_SECTION = "QA-Empty"

NOTIFY_RULE = {
    "audience": "Parents", "event": "Absent", "channel": "App Push", "status": "Active",
    "message": "QA-Your ward {name} was marked absent on {date}. Please contact the school office if this is unexpected.",
}
SETTINGS_RULE = {"rule": "QA-Late threshold", "value": "09:15", "appliesTo": "Employees", "notes": "Arrivals after this time are marked Late."}
DEVICE_LOGS = [
    {"device": "QA-Main Gate Scanner", "person": "Meera Iyer (EMP-001)", "timestamp": "2026-09-14", "time": "08:52", "direction": "In", "result": "Success"},
    {"device": "QA-Main Gate Scanner", "person": "Rohit Menon (EMP-002)", "timestamp": "2026-09-14", "time": "09:21", "direction": "In", "result": "Success"},
    {"device": "QA-Main Gate Scanner", "person": "Meera Iyer (EMP-001)", "timestamp": "2026-09-14", "time": "16:05", "direction": "Out", "result": "Success"},
]

HOMEWORK_TITLE = "QA-Reading response"

# Store Orders needs a ledger that already has something open and something
# closed: To Fulfill must be a strict subset of All Orders, and "fulfil this
# one" must have something to fulfil.
STORE_ORDERS = [
    {"student": "QA-Aarav Sharma", "item": "QA-School Diary", "quantity": 2, "amount": 240, "status": "Pending"},
    {"student": "QA-Ishaan Gupta", "item": "QA-Uniform Shirt", "quantity": 3, "amount": 1350, "status": "Paid"},
    {"student": "QA-Diya Nair", "item": "QA-Sports Kit", "quantity": 1, "amount": 900, "status": "Delivered"},
]


def _demo_student(cur: psycopg.Cursor, school_id: str):
    return cur.execute(
        "SELECT s.id, s.section_id, s.first_name FROM students s JOIN users u ON u.id = s.user_id "
        "WHERE s.school_id = %s AND u.email = %s LIMIT 1",
        (school_id, DEMO_STUDENT_EMAIL),
    ).fetchone()


def _seed_staff_attendance(cur: psycopg.Cursor, school_id: str) -> None:
    staff = cur.execute(
        "SELECT id FROM staff WHERE school_id = %s ORDER BY employee_no LIMIT 3", (school_id,)
    ).fetchall()
    for i, (sid,) in enumerate(staff):
        for j, d in enumerate(STAFF_DAYS):
            # Deterministic mix: one late and one absence per employee, offset so
            # the three rows differ.
            status = "late" if j == (2 + i) % len(STAFF_DAYS) else "absent" if j == (7 + i) % len(STAFF_DAYS) else "present"
            cur.execute(
                "INSERT INTO attendance (school_id, person_type, person_id, date, status) VALUES (%s, 'staff', %s, %s, %s) "
                "ON CONFLICT (school_id, person_type, person_id, date) DO NOTHING",
                (school_id, sid, d, status),
            )


def _seed_student_month(cur: psycopg.Cursor, school_id: str) -> None:
    demo = _demo_student(cur, school_id)
    if demo is None or demo[1] is None:
        return
    student_id, section_id, _ = demo
    students = [r[0] for r in cur.execute(
        "SELECT id FROM students WHERE school_id = %s AND section_id = %s", (school_id, section_id)
    ).fetchall()]
    start, end = STUDENT_MONTH
    d = start
    while d <= end:
        if d.weekday() < 5 and d != QA_HOLIDAY:
            for sid in students:
                status = "absent" if (sid == student_id and d == AARAV_ABSENT) else "present"
                cur.execute(
                    "INSERT INTO attendance (school_id, person_type, person_id, date, status, section_id) "
                    "VALUES (%s, 'student', %s, %s, %s, %s) "
                    "ON CONFLICT (school_id, person_type, person_id, date) DO NOTHING",
                    (school_id, sid, d, status, section_id),
                )
        d += timedelta(days=1)


def _seed_holiday(cur: psycopg.Cursor, school_id: str) -> None:
    exists = cur.execute(
        "SELECT 1 FROM module_records WHERE school_id = %s AND module = 'holidays' AND data->>'date' = %s LIMIT 1",
        (school_id, QA_HOLIDAY.isoformat()),
    ).fetchone()
    if exists:
        return
    cur.execute(
        "INSERT INTO module_records (school_id, module, data) VALUES (%s, 'holidays', %s::jsonb)",
        (school_id, json.dumps({"date": QA_HOLIDAY.isoformat(), "name": "QA-Holiday", "type": "Public Holiday", "description": "QA fixture: a holiday inside a marked month."})),
    )


def _seed_empty_section(cur: psycopg.Cursor, school_id: str) -> None:
    row = cur.execute("SELECT id FROM classes WHERE school_id = %s AND name = %s LIMIT 1", (school_id, SANDBOX_CLASS)).fetchone()
    if row is None:
        row = cur.execute(
            "INSERT INTO classes (school_id, name, level) VALUES (%s, %s, 99) RETURNING id", (school_id, SANDBOX_CLASS)
        ).fetchone()
    class_id = row[0]
    sec = cur.execute("SELECT id FROM sections WHERE school_id = %s AND class_id = %s AND name = %s LIMIT 1", (school_id, class_id, EMPTY_SECTION)).fetchone()
    if sec is None:
        cur.execute("INSERT INTO sections (school_id, class_id, name, capacity) VALUES (%s, %s, %s, 0)", (school_id, class_id, EMPTY_SECTION))


def _seed_record(cur: psycopg.Cursor, school_id: str, module: str, key: str, data: dict) -> None:
    """Insert one module record unless a row with the same ``key`` field value exists."""
    exists = cur.execute(
        "SELECT 1 FROM module_records WHERE school_id = %s AND module = %s AND data->>%s = %s LIMIT 1",
        (school_id, module, key, str(data[key])),
    ).fetchone()
    if exists:
        return
    cur.execute("INSERT INTO module_records (school_id, module, data) VALUES (%s, %s, %s::jsonb)", (school_id, module, json.dumps(data)))


def _seed_device_logs(cur: psycopg.Cursor, school_id: str) -> None:
    for log in DEVICE_LOGS:
        exists = cur.execute(
            "SELECT 1 FROM module_records WHERE school_id = %s AND module = 'attendance-device-logs' "
            "AND data->>'device' = %s AND data->>'person' = %s AND data->>'time' = %s LIMIT 1",
            (school_id, log["device"], log["person"], log["time"]),
        ).fetchone()
        if not exists:
            cur.execute("INSERT INTO module_records (school_id, module, data) VALUES (%s, 'attendance-device-logs', %s::jsonb)", (school_id, json.dumps(log)))


def _seed_store_orders(cur: psycopg.Cursor, school_id: str) -> None:
    for order in STORE_ORDERS:
        exists = cur.execute(
            "SELECT 1 FROM module_records WHERE school_id = %s AND module = 'orders' "
            "AND data->>'student' = %s AND data->>'item' = %s LIMIT 1",
            (school_id, order["student"], order["item"]),
        ).fetchone()
        if not exists:
            cur.execute("INSERT INTO module_records (school_id, module, data) VALUES (%s, 'orders', %s::jsonb)", (school_id, json.dumps(order)))


def _seed_homework(cur: psycopg.Cursor, school_id: str) -> None:
    demo = _demo_student(cur, school_id)
    if demo is None or demo[1] is None:
        return
    student_id, section_id, _ = demo
    subject = cur.execute("SELECT id FROM subjects WHERE school_id = %s AND name = 'English' LIMIT 1", (school_id,)).fetchone()
    teacher = cur.execute("SELECT id FROM staff WHERE school_id = %s AND employee_no = 'EMP-001' LIMIT 1", (school_id,)).fetchone()
    total = cur.execute("SELECT count(*) FROM students WHERE school_id = %s AND section_id = %s", (school_id, section_id)).fetchone()[0]
    task = cur.execute(
        "SELECT id FROM homework_tasks WHERE school_id = %s AND section_id = %s AND title = %s LIMIT 1",
        (school_id, section_id, HOMEWORK_TITLE),
    ).fetchone()
    if task is None:
        task = cur.execute(
            "INSERT INTO homework_tasks (school_id, section_id, subject_id, teacher_id, title, description, task_type, "
            "publish_status, allow_upload, notify, assigned_date, due_date, total_students, max_marks) "
            "VALUES (%s, %s, %s, %s, %s, %s, 'homework', 'published', true, false, %s, %s, %s, 20) RETURNING id",
            (
                school_id, section_id, subject[0] if subject else None, teacher[0] if teacher else None,
                HOMEWORK_TITLE,
                "QA fixture. Read chapter 3 and write a 150-word response:\n• What is the narrator afraid of?\n• Quote one line that shows it.",
                date(2026, 9, 8), date(2026, 9, 30), total,
            ),
        ).fetchone()
    task_id = task[0]
    classmate = cur.execute(
        "SELECT id FROM students WHERE school_id = %s AND section_id = %s AND id <> %s ORDER BY first_name LIMIT 1",
        (school_id, section_id, student_id),
    ).fetchone()
    hand_ins = [
        (student_id, "QA-The narrator is afraid of the dark stairwell. \"Each step groaned like it knew my name.\"", False),
    ]
    if classmate:
        hand_ins.append((classmate[0], "QA-The narrator fears being forgotten. \"Nobody turned when I called.\"", True))
    for sid, content, late in hand_ins:
        exists = cur.execute(
            "SELECT 1 FROM homework_submissions WHERE school_id = %s AND task_id = %s AND student_id = %s LIMIT 1",
            (school_id, task_id, sid),
        ).fetchone()
        if not exists:
            cur.execute(
                "INSERT INTO homework_submissions (school_id, task_id, student_id, content, attachments, submitted_at, is_late, status) "
                "VALUES (%s, %s, %s, %s, '[]'::jsonb, %s, %s, 'submitted')",
                (school_id, task_id, sid, content, "2026-09-10T09:30:00+05:30", late),
            )
    # Cached counters follow the rows, as the API's _recount does.
    cur.execute(
        "UPDATE homework_tasks SET submissions_count = (SELECT count(*) FROM homework_submissions WHERE task_id = %s), "
        "late_count = (SELECT count(*) FROM homework_submissions WHERE task_id = %s AND is_late), "
        "reviewed_count = (SELECT count(*) FROM homework_submissions WHERE task_id = %s AND status = 'reviewed') WHERE id = %s",
        (task_id, task_id, task_id, task_id),
    )


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        _seed_staff_attendance(cur, school_id)
        _seed_student_month(cur, school_id)
        _seed_holiday(cur, school_id)
        _seed_empty_section(cur, school_id)
        _seed_record(cur, school_id, "attendance-notifications", "message", NOTIFY_RULE)
        _seed_record(cur, school_id, "attendance-settings", "rule", SETTINGS_RULE)
        _seed_device_logs(cur, school_id)
        _seed_store_orders(cur, school_id)
        _seed_homework(cur, school_id)
