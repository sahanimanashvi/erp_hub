"""Fixtures for the cross-cutting / non-functional QA drills.

TC-NFR-009 (cross-browser) needs a student it can edit and re-edit in three
browser engines without touching real roster data; TC-NFR-014 (concurrent
edits) needs a record with MANY populated fields, including profile keys the
principal's edit form does not know about, so a lost update is visible.

Idempotent: both students are keyed on their QA- admission numbers.
"""
from __future__ import annotations

import json

import psycopg

CROSSBROWSER_ADM = "QA-NFR-009"
CONCURRENCY_ADM = "QA-NFR-014"


def _section(conn: psycopg.Connection, school_id: str) -> str | None:
    row = conn.execute(
        "SELECT s.id FROM sections s JOIN classes c ON c.id = s.class_id "
        "WHERE s.school_id = %s AND c.name = 'Class 10' AND s.name = 'C' LIMIT 1",
        (school_id,),
    ).fetchone()
    return str(row[0]) if row else None


def _upsert(conn: psycopg.Connection, school_id: str, adm: str, first: str, last: str,
            roll: str, section_id: str | None, profile: dict) -> None:
    row = conn.execute(
        "SELECT id FROM students WHERE school_id = %s AND admission_no = %s",
        (school_id, adm),
    ).fetchone()
    if row:
        conn.execute(
            "UPDATE students SET first_name = %s, last_name = %s, roll_no = %s, "
            "section_id = %s, gender = 'male', date_of_birth = DATE '2010-04-12', "
            "status = 'active', profile = %s WHERE id = %s",
            (first, last, roll, section_id, json.dumps(profile), row[0]),
        )
        return
    conn.execute(
        "INSERT INTO students (id, school_id, admission_no, first_name, last_name, gender, "
        "date_of_birth, roll_no, section_id, status, profile) "
        "VALUES (gen_random_uuid(), %s, %s, %s, %s, 'male', DATE '2010-04-12', %s, %s, 'active', %s)",
        (school_id, adm, first, last, roll, section_id, json.dumps(profile)),
    )


def run(conn: psycopg.Connection, school_id: str) -> None:
    section_id = _section(conn, school_id)

    _upsert(conn, school_id, CROSSBROWSER_ADM, "QA Crossbrowser", "Student", "901", section_id, {
        "bloodGroup": "B+", "category": "General", "nationality": "Indian",
        "email": "qa.crossbrowser@example.test", "contact": "9000000009",
        "address": "1 Browser Lane", "city": "Pune", "state": "Maharashtra", "pincode": "411001",
        "fatherName": "QA Father", "fatherContact": "9000000109", "parent": "QA Father",
        "qa": "TC-NFR-009",
    })

    # Deliberately carries profile keys the principal edit form has no input for
    # (transportRoute, busNo, feePlan, loginEmail...). A save that round-trips the
    # form's own key set must not drop them.
    _upsert(conn, school_id, CONCURRENCY_ADM, "QA Concurrent", "Student", "902", section_id, {
        "bloodGroup": "O+", "category": "OBC", "nationality": "Indian", "religion": "Hindu",
        "aadhaar": "1111 2222 3333",
        "email": "qa.concurrent@example.test", "contact": "9000000014",
        "address": "14 Conflict Road", "city": "Nagpur", "state": "Maharashtra", "pincode": "440001",
        "fatherName": "Original Father", "fatherOccupation": "Engineer", "fatherContact": "9000000114",
        "motherName": "Original Mother", "motherContact": "9000000214",
        "guardianName": "", "parentEmail": "qa.concurrent.parent@example.test",
        "parent": "Original Father",
        "admissionType": "New", "admissionDate": "2025-04-01", "previousSchool": "QA Prep School",
        # keys with no field on the principal's edit form:
        "transportRoute": "QA Route 7", "busNo": "QA-BUS-07", "feePlan": "QA-PLAN-STD",
        "loginEmail": "qa.concurrent@example.test", "hostelRequired": "No",
        "qa": "TC-NFR-014",
    })
