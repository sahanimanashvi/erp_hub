"""QA fixtures for the Fees Management + Payments cases (group E).

Creates, idempotently (every name/code carries a ``QA`` prefix, nothing
non-QA is touched):

* class ``QA Fees`` (level 98) with section ``A`` and three students
  ``QA-FEE-001..003`` (QA Fee Payer / Second / Third);
* a class fee type ``QA Lab Fee`` (module record ``fee-class-fee-type``) and
  the class fee built on it, fee item ``QA Lab Fee — QA Fees`` — the
  "fee type in use" case (TC-FEE-004);
* fee item ``QA Tuition Fee — QA Fees`` (₹4,000, Session 2025-26 · Due Sep)
  with one open invoice per QA student linked through ``fee_item_id`` — the
  structure change → dues propagation case (TC-FEE-009);
* for ``QA-FEE-001``: an OVERDUE invoice ``QA Tuition Fee — Overdue`` (₹3,000,
  due 2026-08-05), a partial invoice, and a 12-month schedule
  ``QA Monthly Tuition — <Mon YYYY>`` (₹2,000/month from Apr 2026; months
  before the current one are paid) for Monthly Fee Payment (TC-PAY-011);
* a late-fee rule ``QA Late Fee Rule`` (₹50 per day after 0 days, applicable
  to ``QA Tuition Fee`` only) in ``pay-late-fee-rule`` (TC-PAY-018);
* transport route ``QA-Fees Route`` with two stops and ``QA-FEE-001/002``
  assigned (TC-FEE-010);
* the CSV next to this module, ``fixtures/qa_students_import.csv`` (two good
  rows + one with an unknown class), for the Bulk Import cases.

Re-running never duplicates: every insert is guarded by a lookup on the QA name.
"""
from __future__ import annotations

import json
from datetime import date

import psycopg

CLASS_NAME = "QA Fees"
CLASS_LEVEL = 98
SECTION_NAME = "A"
PRINCIPAL_EMAIL = "principal@greenvalley.edu"

STUDENTS = [
    ("QA-FEE-001", "QA Fee", "Payer", "Female", date(2013, 1, 15), "91"),
    ("QA-FEE-002", "QA Fee", "Second", "Male", date(2013, 2, 16), "92"),
    ("QA-FEE-003", "QA Fee", "Third", "Male", date(2013, 3, 17), "93"),
]

CLASS_FEE_TYPE = {"name": "QA Lab Fee", "group": "Academic", "session": "2025-26", "enabled": True}
LAB_FEE_ITEM = ("QA Lab Fee — QA Fees", 750, "Session 2025-26 · Due Sep", date(2026, 9, 10))
TUITION_FEE_ITEM = ("QA Tuition Fee — QA Fees", 4000, "Session 2025-26 · Due Sep", date(2026, 9, 10))

OVERDUE_INVOICE = ("QA Tuition Fee — Overdue", 3000, 0, date(2026, 8, 5), "pending")
PARTIAL_INVOICE = ("QA Annual Fee — Partly paid", 5000, 2000, date(2026, 10, 15), "partial")
BULK_INVOICE = ("QA Annual Fee — QA Fees", 5000, 0, date(2026, 10, 15), "pending")

MONTHLY_AMOUNT = 2000
MONTHLY_START = date(2026, 4, 1)
MONTHS = 12

LATE_FEE_RULE = {
    "name": "QA Late Fee Rule", "session": "2025-26", "amount": 50, "afterDays": 0,
    "applicable": ["QA Tuition Fee"], "lateType": "Late Fine", "enabled": True, "mode": "per_day",
}

# TC-PAY-023 (cross-module reconcile) needs an invoice on a child of the DEMO
# PARENT account (parent@demo.skolarbot.com → Aarav Sharma), so the receipt the
# principal records can be looked for in the parent portal as well.
RECONCILE_STUDENT_ADM = "ADM-2026-001"
RECONCILE_INVOICE = ("QA Reconcile Fee", 1200, 0, date(2026, 10, 25), "pending")

ROUTE_NAME = "QA-Fees Route"
ROUTE_STOPS = [{"name": "QA Stop North", "time": "07:20"}, {"name": "QA Stop South", "time": "07:40"}, {"name": "School", "time": "08:00"}]


def _ensure_class(cur: psycopg.Cursor, school_id: str) -> str:
    cur.execute("SELECT id FROM classes WHERE school_id = %s AND name = %s", (school_id, CLASS_NAME))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute("INSERT INTO classes (school_id, name, level) VALUES (%s, %s, %s) RETURNING id", (school_id, CLASS_NAME, CLASS_LEVEL))
    return str(cur.fetchone()[0])


def _ensure_section(cur: psycopg.Cursor, school_id: str, class_id: str) -> str:
    cur.execute("SELECT id FROM sections WHERE school_id = %s AND class_id = %s AND name = %s", (school_id, class_id, SECTION_NAME))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute("INSERT INTO sections (school_id, class_id, name, capacity) VALUES (%s, %s, %s, 40) RETURNING id", (school_id, class_id, SECTION_NAME))
    return str(cur.fetchone()[0])


def _ensure_student(cur: psycopg.Cursor, school_id: str, section_id: str, ay_id: str | None, adm: str, first: str, last: str, gender: str, dob: date, roll: str) -> str:
    cur.execute("SELECT id FROM students WHERE school_id = %s AND admission_no = %s", (school_id, adm))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        """
        INSERT INTO students (school_id, admission_no, first_name, last_name, gender, date_of_birth, roll_no,
                              section_id, academic_year_id, status, profile)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'active', %s::jsonb) RETURNING id
        """,
        (school_id, adm, first, last, gender, dob, roll, section_id, ay_id, json.dumps({"session": "2025-26", "fee_plan": "REGULAR", "class": CLASS_NAME, "qa": True})),
    )
    return str(cur.fetchone()[0])


def _ensure_fee_item(cur: psycopg.Cursor, school_id: str, name: str, amount: int, description: str, due: date) -> str:
    cur.execute("SELECT id FROM fee_items WHERE school_id = %s AND name = %s", (school_id, name))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO fee_items (school_id, name, description, amount, due_date, is_active) VALUES (%s, %s, %s, %s, %s, true) RETURNING id",
        (school_id, name, description, amount, due),
    )
    return str(cur.fetchone()[0])


def _ensure_invoice(cur: psycopg.Cursor, school_id: str, recipient: str, student_id: str, student_name: str,
                    title: str, amount: int, paid: int, due: date, status: str, fee_item_id: str | None = None) -> str:
    cur.execute("SELECT id FROM invoices WHERE school_id = %s AND student_id = %s AND title = %s", (school_id, student_id, title))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        """
        INSERT INTO invoices (school_id, recipient_user_id, student_id, student_name, fee_item_id, title,
                              amount, amount_paid, due_date, status, issued_by)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id
        """,
        (school_id, recipient, student_id, student_name, fee_item_id, title, amount, paid, due, status, recipient),
    )
    inv_id = str(cur.fetchone()[0])
    if paid > 0:
        # A paid share is backed by a real payment row so receipt reports agree with the invoice.
        cur.execute(
            "INSERT INTO payments (school_id, invoice_id, amount, method, reference, status, paid_by) VALUES (%s, %s, %s, 'cash', %s, 'success', %s)",
            (school_id, inv_id, paid, f"QA-SEED/{title[:40]}", recipient),
        )
    return inv_id


def _ensure_record(cur: psycopg.Cursor, school_id: str, module: str, name: str, data: dict, created_by: str) -> str:
    cur.execute("SELECT id FROM module_records WHERE school_id = %s AND module = %s AND data->>'name' = %s", (school_id, module, name))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO module_records (school_id, module, data, created_by) VALUES (%s, %s, %s::jsonb, %s) RETURNING id",
        (school_id, module, json.dumps(data), created_by),
    )
    return str(cur.fetchone()[0])


def run(conn: psycopg.Connection, school_id: str) -> None:
    today = date.today()
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM users WHERE email = %s", (PRINCIPAL_EMAIL,))
        row = cur.fetchone()
        if not row:
            raise RuntimeError(f"{PRINCIPAL_EMAIL} not found — seed the demo school first")
        principal = str(row[0])
        cur.execute("SELECT id FROM academic_years WHERE school_id = %s AND is_current ORDER BY created_at LIMIT 1", (school_id,))
        row = cur.fetchone()
        ay_id = str(row[0]) if row else None

        class_id = _ensure_class(cur, school_id)
        section_id = _ensure_section(cur, school_id, class_id)
        ids: dict[str, str] = {}
        names: dict[str, str] = {}
        for adm, first, last, gender, dob, roll in STUDENTS:
            ids[adm] = _ensure_student(cur, school_id, section_id, ay_id, adm, first, last, gender, dob, roll)
            names[adm] = f"{first} {last}"

        # --- fee type in use + class fees (fee items) --------------------------
        _ensure_record(cur, school_id, "fee-class-fee-type", CLASS_FEE_TYPE["name"], CLASS_FEE_TYPE, principal)
        _ensure_fee_item(cur, school_id, *LAB_FEE_ITEM)
        tuition_item = _ensure_fee_item(cur, school_id, *TUITION_FEE_ITEM)
        for adm in ids:
            _ensure_invoice(cur, school_id, principal, ids[adm], names[adm], TUITION_FEE_ITEM[0], TUITION_FEE_ITEM[1], 0, TUITION_FEE_ITEM[3], "pending", tuition_item)

        # --- QA-FEE-001: overdue, partial, and a monthly schedule ---------------
        payer = ids["QA-FEE-001"]
        _ensure_invoice(cur, school_id, principal, payer, names["QA-FEE-001"], *OVERDUE_INVOICE)
        _ensure_invoice(cur, school_id, principal, payer, names["QA-FEE-001"], *PARTIAL_INVOICE)
        for k in range(MONTHS):
            y = MONTHLY_START.year + (MONTHLY_START.month - 1 + k) // 12
            mo = (MONTHLY_START.month - 1 + k) % 12 + 1
            due = date(y, mo, 5)
            past = (y, mo) < (today.year, today.month)
            _ensure_invoice(cur, school_id, principal, payer, names["QA-FEE-001"], f"QA Monthly Tuition — {due.strftime('%b %Y')}",
                            MONTHLY_AMOUNT, MONTHLY_AMOUNT if past else 0, due, "paid" if past else "pending")

        # --- QA-FEE-002/003: one open invoice each for bulk discount / extra fee --
        for adm in ("QA-FEE-002", "QA-FEE-003"):
            _ensure_invoice(cur, school_id, principal, ids[adm], names[adm], *BULK_INVOICE)

        # --- TC-PAY-023: an open fee on the demo parent's child -----------------
        cur.execute("SELECT id, first_name, last_name FROM students WHERE school_id = %s AND admission_no = %s", (school_id, RECONCILE_STUDENT_ADM))
        row = cur.fetchone()
        if row:
            rec_student, rec_name = str(row[0]), f"{row[1]} {row[2] or ''}".strip()
            cur.execute(
                """
                SELECT u.id FROM users u
                JOIN guardians g ON g.user_id = u.id
                JOIN student_guardians sg ON sg.guardian_id = g.id
                WHERE sg.student_id = %s LIMIT 1
                """,
                (rec_student,),
            )
            grow = cur.fetchone()
            _ensure_invoice(cur, school_id, str(grow[0]) if grow else principal, rec_student, rec_name, *RECONCILE_INVOICE)

        # --- late fee rule ------------------------------------------------------
        _ensure_record(cur, school_id, "pay-late-fee-rule", LATE_FEE_RULE["name"], LATE_FEE_RULE, principal)

        # --- transport route + assignments ---------------------------------------
        cur.execute("SELECT id FROM transport_routes WHERE school_id = %s AND name = %s", (school_id, ROUTE_NAME))
        row = cur.fetchone()
        if row:
            route_id = str(row[0])
        else:
            cur.execute(
                "INSERT INTO transport_routes (school_id, name, vehicle_no, driver_name, driver_phone, stops, fare, is_active) VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s, true) RETURNING id",
                (school_id, ROUTE_NAME, "QA-01-FEES", "QA Driver", "9876500099", json.dumps(ROUTE_STOPS), 900),
            )
            route_id = str(cur.fetchone()[0])
        for adm, stop in (("QA-FEE-001", "QA Stop North"), ("QA-FEE-002", "QA Stop South")):
            cur.execute("SELECT 1 FROM transport_assignments WHERE school_id = %s AND student_id = %s AND route_id = %s", (school_id, ids[adm], route_id))
            if not cur.fetchone():
                cur.execute("INSERT INTO transport_assignments (school_id, student_id, route_id, stop_name) VALUES (%s, %s, %s, %s)", (school_id, ids[adm], route_id, stop))
