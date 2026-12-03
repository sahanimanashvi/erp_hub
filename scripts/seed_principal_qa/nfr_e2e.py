"""Fixture for TC-NFR-024 — the end-to-end chain followed for one student.

The chain is walked on the demo student the other portals are wired to
(``student@demo.skolarbot.com`` = Aarav Sharma, Class 10 Section A), so the same
figures can be read back in the student (:3001) and parent (:3003) portals. This
module only creates the things the chain needs to exist before it starts: a bus
route to assign him to, a fee item to bill him from, and an exam with two papers
to mark and publish. The chain itself (assignment, invoice, payment, attendance,
marks, publication) is performed through the portal.

Idempotent: everything is keyed on its QA-E2E name.
"""
from __future__ import annotations

import json

import psycopg

ROUTE_NAME = "QA-E2E Route 24"
ROUTE_VEHICLE = "QA-E2E-24"
STOP_NAME = "QA-E2E Stop 24"
FEE_ITEM_NAME = "QA-E2E Term Fee"
FEE_AMOUNT = 7500
EXAM_NAME = "QA-E2E Term 1 (Class 10 A)"
PAPERS = [("Mathematics", 100), ("Science", 100)]


def _one(conn, sql, args=()):
    row = conn.execute(sql, args).fetchone()
    return row[0] if row else None


def run(conn: psycopg.Connection, school_id: str) -> None:
    section_id = _one(conn,
        "SELECT s.id FROM sections s JOIN classes c ON c.id = s.class_id "
        "WHERE s.school_id = %s AND c.name = 'Class 10' AND s.name = 'A' LIMIT 1", (school_id,))
    class_id = _one(conn, "SELECT id FROM classes WHERE school_id = %s AND name = 'Class 10' LIMIT 1", (school_id,))
    year_id = _one(conn, "SELECT id FROM academic_years WHERE school_id = %s AND is_current ORDER BY name LIMIT 1", (school_id,))
    scheme_id = _one(conn, "SELECT id FROM grading_schemes WHERE school_id = %s ORDER BY name LIMIT 1", (school_id,))

    # ---- the bus route the student is assigned to ----
    if not _one(conn, "SELECT id FROM transport_routes WHERE school_id = %s AND name = %s", (school_id, ROUTE_NAME)):
        conn.execute(
            "INSERT INTO transport_routes (id, school_id, name, vehicle_no, driver_name, driver_phone, stops, fare, is_active) "
            "VALUES (gen_random_uuid(), %s, %s, %s, 'QA-E2E Driver', '9800000024', %s, 900, true)",
            (school_id, ROUTE_NAME, ROUTE_VEHICLE,
             json.dumps([{"name": STOP_NAME, "time": "07:30"}, {"name": "School", "time": "08:05"}])),
        )

    # ---- the fee the student is billed ----
    if not _one(conn, "SELECT id FROM fee_items WHERE school_id = %s AND name = %s", (school_id, FEE_ITEM_NAME)):
        conn.execute(
            "INSERT INTO fee_items (id, school_id, name, description, amount, is_active) "
            "VALUES (gen_random_uuid(), %s, %s, 'Seeded for TC-NFR-024.', %s, true)",
            (school_id, FEE_ITEM_NAME, FEE_AMOUNT),
        )

    # ---- the exam that gets marked and published ----
    exam_id = _one(conn, "SELECT id FROM erp_exams WHERE school_id = %s AND name = %s", (school_id, EXAM_NAME))
    if not exam_id:
        exam_id = _one(conn,
            "INSERT INTO erp_exams (id, school_id, section_id, class_id, academic_year_id, grading_scheme_id, "
            "name, exam_type, exam_term, subject_scope, start_date, end_date, marks_status, result_status, "
            "pass_pct, total_students, description, is_enabled) "
            "VALUES (gen_random_uuid(), %s, %s, %s, %s, %s, %s, 'unit_test', 'Term 1', 'All Subjects', "
            "DATE '2026-09-21', DATE '2026-09-22', 'pending', 'not_published', 33, 0, "
            "'Seeded for the end-to-end data-consistency walk (TC-NFR-024).', true) RETURNING id",
            (school_id, section_id, class_id, year_id, scheme_id, EXAM_NAME))

    for position, (subject, max_marks) in enumerate(PAPERS):
        if _one(conn, "SELECT id FROM exam_papers WHERE exam_id = %s AND subject_name = %s", (exam_id, subject)):
            continue
        subject_id = _one(conn, "SELECT id FROM subjects WHERE school_id = %s AND name = %s LIMIT 1", (school_id, subject))
        conn.execute(
            "INSERT INTO exam_papers (id, school_id, exam_id, subject_id, subject_name, paper_date, start_time, "
            "end_time, room, max_marks, pass_marks, position) "
            "VALUES (gen_random_uuid(), %s, %s, %s, %s, DATE '2026-09-21' + %s, TIME '09:00', TIME '11:00', "
            "'QA-E2E', %s, 33, %s)",
            (school_id, exam_id, subject_id, subject, position, max_marks, position),
        )
