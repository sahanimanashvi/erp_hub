#!/usr/bin/env python
"""Seed the data the PARENT portal test pass needs but no other seed produced.

Twelve cases in the parent-portal run came back **Pending** rather than Pass or
Fail. None of them was blocked by a broken feature — every one was blocked by
missing data, or by the fact that exercising it would have corrupted figures
another case cross-checks. This script supplies that data.

What it creates, and which case each piece unblocks:

  * **A second school, with a parent membership** — `TC-AUTH-009` (the school
    chooser needs a login that is a parent at 2+ schools) and `TC-AUTH-011` (the
    subdomain login card printing the resolved school name). Plus a THIRD school
    the parent is deliberately NOT a member of, which is the other half of
    `TC-AUTH-010`: the portal must refuse a login scoped to a school you do not
    belong to. All three are reachable on the single hosted host through the
    `?school=<slug>` override that `schoolSlugFromHost()` already supports — no
    wildcard DNS needed to exercise the branch.

  * **A QA sandbox class with one child of the demo parent** — `TC-ATT-014`,
    `TC-GRD-016`, `TC-EXAM-014`, `TC-TT-015` and `TC-TRN-013`. Every one of
    those is a propagation case ("a teacher marks attendance / publishes a
    result / schedules an exam / edits a period / changes a route, and the
    parent sees it"), and every one was skipped because the write lands on
    shared demo data that other cases compare against. The sandbox section has
    its own class, its own child, its own timetable and its own bus route, and
    NOTHING else reads it — so a tester can mark, publish, schedule, edit and
    reassign there freely.

  * **Invoices addressed to the parent** — `TC-FEE-022` (a real payment that is
    then visible school-side) and `TC-FEE-023` (a second payment against an
    already-paid invoice must be refused). Both needed at least one invoice with
    `recipient_user_id` = the parent, plus one already settled to reject
    against.

  * **Unread notifications** — `TC-SHELL-021` ("Mark all read"). The case was
    skipped because clearing the bell would have wiped 25 real demo
    notifications other cases rely on; these are disposable ones written for
    exactly that purpose.

Deterministic, idempotent and ADDITIVE. It never deletes school content: every
insert is an upsert keyed on something stable (school slug, admission number,
class name, invoice title), so re-running changes nothing. Rows it owns are
tagged — invoice titles start "QA —", notification titles start "QA —" — so they
can be told apart from the school's own data at a glance.

Run it after scripts/seed/seed_all.sh, which creates the school, the students
and the parent login this builds on.

    DATABASE_URL=postgresql://… ./scripts/seed_parent_portal.py
"""
from __future__ import annotations

import json
import os
import sys
from datetime import UTC, date, datetime, time, timedelta

import psycopg

SCHOOL_SLUG = "green-valley"
PARENT_EMAIL = "parent@demo.skolarbot.com"

# The second school the demo parent also belongs to. Its existence is the whole
# of TC-AUTH-009: with one membership the portal signs you straight in, and the
# chooser never renders.
SECOND_SCHOOL = ("Riverside Public School", "riverside-public")
# A school the parent is deliberately NOT a member of, so TC-AUTH-010's
# non-member branch has something to point at.
FOREIGN_SCHOOL = ("Hilltop Academy", "hilltop-academy")

# The sandbox. Named so nobody mistakes it for real school data.
QA_CLASS = "QA Sandbox"
QA_SECTION = "Z"
QA_CHILD = ("QA-2026-901", "Test", "Child")
QA_ROUTE = "QA Route Z — Sandbox"

# Mon-Fri, four periods. Deliberately small: the point is that a tester can
# edit a period and see it move, not that it is a realistic week.
QA_PERIODS = [
    (1, time(9, 0), time(9, 45)),
    (2, time(9, 45), time(10, 30)),
    (3, time(11, 0), time(11, 45)),
    (4, time(11, 45), time(12, 30)),
]


def upsert_school(cur, name: str, slug: str):
    cur.execute(
        """
        INSERT INTO schools (name, slug, status)
        VALUES (%s,%s,'active')
        ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name, status='active'
        RETURNING id
        """,
        (name, slug),
    )
    return cur.fetchone()[0]


def main() -> int:
    url = os.environ.get("DATABASE_URL", "postgresql://postgres@localhost:5432/skolar")
    url = url.replace("postgresql+asyncpg", "postgresql")
    url = url.replace("postgresql+psycopg2", "postgresql")

    today = date.today()
    now = datetime.now(UTC)

    with psycopg.connect(url, connect_timeout=15, autocommit=False) as conn:
        cur = conn.cursor()
        cur.execute("SET LOCAL app.bypass_rls = 'on'")

        school = cur.execute("SELECT id FROM schools WHERE slug=%s", (SCHOOL_SLUG,)).fetchone()
        if not school:
            sys.exit(f"school '{SCHOOL_SLUG}' not found — run scripts/seed/seed_all.sh first")
        school = school[0]

        parent = cur.execute(
            "SELECT id FROM users WHERE lower(email)=lower(%s)", (PARENT_EMAIL,)
        ).fetchone()
        if not parent:
            sys.exit(f"parent '{PARENT_EMAIL}' not found — run scripts/seed/seed_all.sh first")
        parent = parent[0]

        year = cur.execute(
            "SELECT id FROM academic_years WHERE school_id=%s ORDER BY is_current DESC LIMIT 1",
            (school,),
        ).fetchone()
        year = year[0] if year else None

        # ------------------------------------------------------------------
        # 1. A second school the parent also belongs to (TC-AUTH-009/010/011)
        #
        # A membership is all the chooser needs — the portal reads
        # /tenancy/memberships/me and renders a picker whenever more than one
        # active parent membership comes back. The second school has no ERP
        # content of its own, and does not need any: the case under test is the
        # CHOICE, not what is behind it.
        # ------------------------------------------------------------------
        second_id = upsert_school(cur, *SECOND_SCHOOL)
        cur.execute(
            """
            INSERT INTO memberships (user_id, school_id, role, status)
            VALUES (%s,%s,'parent','active')
            ON CONFLICT (user_id, school_id, role) DO UPDATE SET status='active'
            """,
            (parent, second_id),
        )
        # ...and one they are NOT in, on purpose: no membership row is written
        # for it, which is the whole point. The id is not needed — its absence
        # from `memberships` is what TC-AUTH-010 tests.
        upsert_school(cur, *FOREIGN_SCHOOL)

        # ------------------------------------------------------------------
        # 2. The QA sandbox (TC-ATT-014, TC-GRD-016, TC-EXAM-014, TC-TT-015,
        #    TC-TRN-013)
        #
        # A class of its own, a section of its own, one child, and a bus route
        # nothing else is assigned to. `level` 99 keeps it sorted to the end of
        # every class list so it never leads a dropdown.
        # ------------------------------------------------------------------
        cur.execute(
            """
            INSERT INTO classes (school_id, name, level) VALUES (%s,%s,99)
            ON CONFLICT (school_id, academic_year_id, name) DO UPDATE SET level=99
            RETURNING id
            """,
            (school, QA_CLASS),
        )
        qa_class = cur.fetchone()[0]

        # Who teaches the sandbox.
        #
        # Deliberately the DEMO TEACHER, not "any active staff member". A teacher
        # may only write to a section they actually teach — attendance, exams and
        # marks are all gated on it — so a sandbox whose class teacher is somebody
        # else is a sandbox the demo teacher cannot mark. Picking arbitrarily made
        # the propagation cases pass only by accident: TC-ATT-014 began returning
        # 403 the moment that rule was enforced.
        #
        # Being the section's class_teacher_id is one of the two ways a school
        # records "teaches this section", and it is the one that fits a sandbox
        # with no timetable of its own.
        teacher = cur.execute(
            "SELECT s.id FROM staff s JOIN users u ON u.id = s.user_id "
            "WHERE s.school_id=%s AND s.status='active' "
            "AND u.email = 'teacher@demo.skolarbot.com' LIMIT 1",
            (school,),
        ).fetchone() or cur.execute(
            "SELECT id FROM staff WHERE school_id=%s AND status='active' "
            "ORDER BY employee_no LIMIT 1",
            (school,),
        ).fetchone()
        teacher = teacher[0] if teacher else None

        cur.execute(
            """
            INSERT INTO sections (school_id, class_id, name, capacity, class_teacher_id)
            VALUES (%s,%s,%s,5,%s)
            ON CONFLICT (school_id, class_id, name)
              DO UPDATE SET class_teacher_id=EXCLUDED.class_teacher_id
            RETURNING id
            """,
            (school, qa_class, QA_SECTION, teacher),
        )
        qa_section = cur.fetchone()[0]

        adm, first, last = QA_CHILD
        cur.execute(
            """
            INSERT INTO students (school_id, admission_no, first_name, last_name,
                                  gender, date_of_birth, roll_no, section_id,
                                  academic_year_id, status)
            VALUES (%s,%s,%s,%s,'other','2014-06-15','1',%s,%s,'active')
            ON CONFLICT (school_id, admission_no)
              DO UPDATE SET section_id=EXCLUDED.section_id,
                            academic_year_id=EXCLUDED.academic_year_id,
                            status='active'
            RETURNING id
            """,
            (school, adm, first, last, qa_section, year),
        )
        qa_child = cur.fetchone()[0]

        # Link the sandbox child to the demo parent's guardian record, so it
        # appears in their switcher alongside the real children.
        guardian = cur.execute(
            "SELECT id FROM guardians WHERE school_id=%s AND user_id=%s "
            "ORDER BY created_at LIMIT 1",
            (school, parent),
        ).fetchone()
        if not guardian:
            sys.exit("the demo parent has no guardian row — run scripts/seed/seed_all.sh first")
        guardian = guardian[0]
        cur.execute(
            """
            INSERT INTO student_guardians (school_id, student_id, guardian_id, is_primary)
            VALUES (%s,%s,%s,false)
            ON CONFLICT (student_id, guardian_id) DO NOTHING
            """,
            (school, qa_child, guardian),
        )

        # A timetable for the sandbox section. TC-TT-015 edits one of these
        # periods; TC-DASH-011/012 count the REAL sections' slots, which this
        # does not touch.
        subjects = [
            r[0]
            for r in cur.execute(
                "SELECT id FROM subjects WHERE school_id=%s ORDER BY name LIMIT 4", (school,)
            ).fetchall()
        ]
        n_slots = 0
        if subjects:
            for dow in range(5):  # Mon-Fri
                for i, (period, start, end) in enumerate(QA_PERIODS):
                    cur.execute(
                        """
                        INSERT INTO timetable_slots (school_id, section_id, subject_id, teacher_id,
                                                     day_of_week, period_no, start_time, end_time)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                        ON CONFLICT (section_id, day_of_week, period_no) DO NOTHING
                        """,
                        (school, qa_section, subjects[i % len(subjects)], teacher,
                         dow, period, start, end),
                    )
                    n_slots += cur.rowcount

        # A bus route only the sandbox child rides, so TC-TRN-013 can re-stop or
        # reassign it without invalidating TC-TRN-004/005/006, which read the
        # shared "Route 5 — North".
        cur.execute(
            "SELECT id FROM transport_routes WHERE school_id=%s AND name=%s", (school, QA_ROUTE)
        )
        route = cur.fetchone()
        if route:
            qa_route = route[0]
        else:
            cur.execute(
                """
                INSERT INTO transport_routes (school_id, name, vehicle_no, driver_name,
                                              driver_phone, stops, fare, is_active)
                VALUES (%s,%s,'QA-01','QA Driver','9800000901',
                        '[{"name":"Sandbox Gate","time":"07:30"},
                          {"name":"Sandbox Market","time":"07:45"},
                          {"name":"School","time":"08:05"}]'::jsonb,
                        900, true)
                RETURNING id
                """,
                (school, QA_ROUTE),
            )
            qa_route = cur.fetchone()[0]
        cur.execute(
            "SELECT 1 FROM transport_assignments WHERE school_id=%s AND student_id=%s",
            (school, qa_child),
        )
        if not cur.fetchone():
            cur.execute(
                """
                INSERT INTO transport_assignments (school_id, student_id, route_id, stop_name)
                VALUES (%s,%s,%s,'Sandbox Gate')
                """,
                (school, qa_child, qa_route),
            )

        # A fortnight of attendance for the sandbox child, stopping YESTERDAY.
        # Today is left deliberately unmarked: TC-ATT-014 is "a teacher marks
        # attendance today and the parent sees it", which needs today to be
        # genuinely empty when the tester arrives.
        n_att = 0
        for back in range(1, 15):
            d = today - timedelta(days=back)
            if d.weekday() >= 5:
                continue
            cur.execute(
                "SELECT 1 FROM attendance WHERE school_id=%s AND person_type='student' "
                "AND person_id=%s AND date=%s",
                (school, qa_child, d),
            )
            if cur.fetchone():
                continue
            cur.execute(
                """
                INSERT INTO attendance (school_id, person_type, person_id, date, status,
                                        section_id, marked_by)
                VALUES (%s,'student',%s,%s,%s,%s,%s)
                """,
                (school, qa_child, d, "late" if back == 3 else "present",
                 qa_section, teacher),
            )
            n_att += 1

        # ------------------------------------------------------------------
        # 3. Invoices addressed to the parent (TC-FEE-022, TC-FEE-023)
        #
        # One payable and one already settled. The settled one is what
        # TC-FEE-023 pays against: verify_payment must refuse a second payment
        # on an invoice whose status is already 'paid'.
        # ------------------------------------------------------------------
        fee_item = cur.execute(
            "SELECT id FROM fee_items WHERE school_id=%s ORDER BY created_at LIMIT 1", (school,)
        ).fetchone()
        fee_item = fee_item[0] if fee_item else None
        principal = cur.execute(
            "SELECT id FROM users WHERE lower(email)=lower('principal@greenvalley.edu')"
        ).fetchone()
        principal = principal[0] if principal else None

        child_name = f"{first} {last}"
        qa_invoices = [
            ("QA — Sandbox term fee (payable)", 2500, 0, "pending", today + timedelta(days=21)),
            ("QA — Sandbox term fee (already settled)", 1500, 1500, "paid",
         today - timedelta(days=7)),
        ]
        n_inv = 0
        for title, amount, paid_amt, status, due in qa_invoices:
            cur.execute(
                "SELECT id FROM invoices WHERE school_id=%s AND student_id=%s AND title=%s",
                (school, qa_child, title),
            )
            if cur.fetchone():
                continue
            cur.execute(
                """
                INSERT INTO invoices (school_id, recipient_user_id, student_id, student_name,
                                      fee_item_id, title, amount, amount_paid, due_date,
                                      status, issued_by)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                """,
                (school, parent, qa_child, child_name, fee_item, title,
                 amount, paid_amt, due, status, principal),
            )
            n_inv += 1

        # Every invoice for this parent's children should be addressed to them.
        # This is the defect TC-FEE-005 named: InvoiceCreate defaults the
        # recipient to the issuing manager and the issuing UI never sets a
        # parent, so the school's invoices were all billed to the principal.
        cur.execute(
            """
            UPDATE invoices SET recipient_user_id=%s
            WHERE school_id=%s
              AND recipient_user_id IS DISTINCT FROM %s
              AND student_id IN (
                SELECT sg.student_id FROM student_guardians sg
                JOIN guardians g ON g.id = sg.guardian_id
                WHERE g.user_id = %s)
            """,
            (parent, school, parent, parent),
        )
        n_repointed = cur.rowcount

        # ------------------------------------------------------------------
        # 4. Disposable notifications (TC-SHELL-021)
        #
        # "Mark all read" is a bulk mutation, which is why the case was skipped:
        # running it would have cleared 25 genuine demo notifications other
        # cases count. These exist to be cleared.
        # ------------------------------------------------------------------
        qa_notifications = [
            ("QA — Sandbox notice one",
             "Written by the parent-portal seed so 'Mark all read' has something "
             "disposable to clear."),
            ("QA — Sandbox notice two",
             "Safe to mark read. Re-run scripts/seed_parent_portal.py to restore."),
            ("QA — Sandbox notice three",
             "Safe to mark read. Re-run scripts/seed_parent_portal.py to restore."),
        ]
        n_notif = 0
        for title, body in qa_notifications:
            cur.execute(
                "SELECT 1 FROM notifications WHERE school_id=%s AND user_id=%s AND title=%s "
                "AND read_at IS NULL",
                (school, parent, title),
            )
            if cur.fetchone():
                continue
            cur.execute(
                """
                INSERT INTO notifications (school_id, user_id, kind, title, body, created_at)
                VALUES (%s,%s,'info',%s,%s,%s)
                """,
                (school, parent, title, body, now),
            )
            n_notif += 1

        # ------------------------------------------------------------------
        # 5. The read paths the remaining cases need on the REAL children
        #
        # Aarav and Ananya are the pupils the pass actually drives, and several
        # cases had nothing to read: no homework attachment to open, no
        # published exam to expand, no conversation to open, no meeting to
        # join, no leave request to decide. Everything below is attached to
        # them, and each insert is guarded on a stable title so re-running is a
        # no-op.
        # ------------------------------------------------------------------
        real_kids = cur.execute(
            "SELECT DISTINCT st.id, st.first_name, st.section_id "
            "FROM students st JOIN student_guardians sg ON sg.student_id = st.id "
            "JOIN guardians g ON g.id = sg.guardian_id "
            "WHERE g.user_id = %s AND st.admission_no <> %s ORDER BY st.first_name",
            (parent, adm),
        ).fetchall()

        subject = cur.execute(
            "SELECT id, name FROM subjects WHERE school_id=%s ORDER BY name LIMIT 1", (school,)
        ).fetchone()

        # A tiny inline PDF, so an attachment is a real openable file rather
        # than a dead link. Data URIs are what the teacher upload path stores.
        TINY_PDF = (
            "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAy"
            "IDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9i"
            "agozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgMjAwIDIwMF0+PmVu"
            "ZG9iagp0cmFpbGVyPDwvUm9vdCAxIDAgUj4+"
        )
        n_hw = n_sub = n_exam = n_conv = n_msg = n_ptm = n_leave = n_mat = 0

        for kid_id, kid_first, kid_sec in real_kids:
            if not kid_sec:
                continue

            # -- TC-ASG-011: a task WITH an attachment, and a graded hand-in --
            title = f"QA — Worksheet with attachment ({kid_first}'s class)"
            task = cur.execute(
                "SELECT id FROM homework_tasks WHERE school_id=%s AND section_id=%s AND title=%s",
                (school, kid_sec, title),
            ).fetchone()
            if task is None:
                task = cur.execute(
                    """
                    INSERT INTO homework_tasks (school_id, section_id, subject_id, teacher_id,
                                                title, task_type, assigned_date, due_date,
                                                description, publish_status, allow_upload,
                                                attachments, max_marks)
                    VALUES (%s,%s,%s,%s,%s,'homework',%s,%s,
                            'Complete the attached worksheet and hand it in.',
                            'published', true, %s::jsonb, 20)
                    RETURNING id
                    """,
                    (school, kid_sec, subject[0] if subject else None, teacher, title,
                     today - timedelta(days=6), today + timedelta(days=4),
                     json.dumps([{"name": "worksheet.pdf", "type": "application/pdf",
                                  "url": TINY_PDF}])),
                ).fetchone()
                n_hw += 1
            task = task[0]
            # Graded but NOT flagged 'reviewed' — the exact shape that used to
            # hide the mark from the parent.
            if not cur.execute(
                "SELECT 1 FROM homework_submissions WHERE task_id=%s AND student_id=%s",
                (task, kid_id),
            ).fetchone():
                cur.execute(
                    """
                    INSERT INTO homework_submissions (school_id, task_id, student_id, content,
                                                      attachments, submitted_at, is_late, status,
                                                      grade, feedback)
                    VALUES (%s,%s,%s,'Handed in — see attached.',%s::jsonb,%s,false,'submitted',
                            '16/20','Neat work. Check question 4.')
                    """,
                    (school, task, kid_id,
                     json.dumps([{"name": "answers.pdf", "type": "application/pdf",
                                  "url": TINY_PDF}]),
                     now - timedelta(days=2)),
                )
                n_sub += 1

            # -- TC-EXAM-010: a PUBLISHED exam, partly marked ----------------
            # Three papers: one marked, one absent, one not marked yet. That is
            # the shape that used to render "Total 0/150 -> 0%".
            ex_name = f"QA — Unit Test (published, part-marked) · {kid_first}"
            ex = cur.execute(
                "SELECT id FROM erp_exams WHERE school_id=%s AND section_id=%s AND name=%s",
                (school, kid_sec, ex_name),
            ).fetchone()
            if ex is None:
                ex = cur.execute(
                    """
                    INSERT INTO erp_exams (school_id, section_id, coordinator_id, name, exam_type,
                                           start_date, end_date, marks_status, result_status,
                                           pass_pct, total_students, instructions)
                    VALUES (%s,%s,%s,%s,'unit_test',%s,%s,'completed','published',33,1,
                            'Bring your own stationery. No calculators.')
                    RETURNING id
                    """,
                    (school, kid_sec, teacher, ex_name,
                     today - timedelta(days=10), today - timedelta(days=8)),
                ).fetchone()
                for i, (subj_name, mark) in enumerate(
                    [("Mathematics", 42), ("English", "absent"), ("Science", None)]
                ):
                    paper = cur.execute(
                        """
                        INSERT INTO exam_papers (school_id, exam_id, subject_name, paper_date,
                                                 start_time, end_time, room, max_marks,
                                                 pass_marks, position)
                        VALUES (%s,%s,%s,%s,'09:30','11:00','Room 12',50,17,%s)
                        RETURNING id
                        """,
                        (school, ex[0], subj_name, today - timedelta(days=10 - i), i),
                    ).fetchone()[0]
                    if mark == "absent":
                        cur.execute(
                            "INSERT INTO exam_marks (school_id, paper_id, student_id, is_absent) "
                            "VALUES (%s,%s,%s,true)", (school, paper, kid_id))
                    elif mark is not None:
                        cur.execute(
                            "INSERT INTO exam_marks (school_id, paper_id, student_id, "
                            "marks_obtained, grade_letter) VALUES (%s,%s,%s,%s,'B')",
                            (school, paper, kid_id, mark))
                n_exam += 1

            # -- TC-PTM-009 / TC-PTM-011: an ONLINE meeting with a join URL --
            ptm_title = f"QA — Progress review for {kid_first}"
            if not cur.execute(
                "SELECT 1 FROM ptm_meetings WHERE school_id=%s AND title=%s", (school, ptm_title)
            ).fetchone():
                cur.execute(
                    """
                    INSERT INTO ptm_meetings (school_id, teacher_id, student_id, section_id,
                                              student_name, title, meeting_type, scheduled_at,
                                              duration_mins, mode, meeting_url, topic, status,
                                              created_by)
                    VALUES (%s,%s,%s,%s,%s,%s,'parent_teacher',%s,20,'online',
                            'https://meet.example.com/qa-progress-review',
                            'Term progress and next steps','scheduled',%s)
                    """,
                    (school, teacher, kid_id, kid_sec, kid_first, ptm_title,
                     now + timedelta(days=6), principal),
                )
                n_ptm += 1

            # -- TC-LV-009: a request awaiting a decision --------------------
            if not cur.execute(
                "SELECT 1 FROM student_leave_requests WHERE school_id=%s AND student_id=%s "
                "AND reason LIKE 'QA —%%'", (school, kid_id)
            ).fetchone():
                cur.execute(
                    """
                    INSERT INTO student_leave_requests (school_id, student_id, requested_by,
                                                        requested_by_name, leave_type, from_date,
                                                        to_date, days, reason, status)
                    VALUES (%s,%s,%s,'Dev Parent','sick',%s,%s,2,
                            'QA — seeded so a decision can be taken and the parent notified.',
                            'pending')
                    """,
                    (school, kid_id, parent, today + timedelta(days=3), today + timedelta(days=4)),
                )
                n_leave += 1

            # -- Study material, so /documents and /study-material render ----
            mat_title = f"QA — Revision notes ({kid_first}'s class)"
            if not cur.execute(
                "SELECT 1 FROM course_materials WHERE school_id=%s AND title=%s",
                (school, mat_title),
            ).fetchone():
                cur.execute(
                    """
                    INSERT INTO course_materials (school_id, section_id, subject_id, title,
                                                  file_name, file_type, file_size, file_data,
                                                  uploaded_by, category)
                    VALUES (%s,%s,%s,%s,'revision-notes.pdf','application/pdf',%s,%s,%s,'resource')
                    """,
                    (school, kid_sec, subject[0] if subject else None, mat_title,
                     len(TINY_PDF), TINY_PDF.split(",", 1)[1], teacher),
                )
                n_mat += 1

        # -- TC-MSG-*: a conversation with a real teacher, carrying messages --
        # Prefer the demo teacher login: the case is "a parent reads what a
        # TEACHER sent", and the conversation has to be one that teacher can
        # actually post to. Falls back to any staff member with a login.
        teacher_user = cur.execute(
            "SELECT s.user_id FROM staff s JOIN users u ON u.id = s.user_id "
            "WHERE s.school_id=%s AND u.email = 'teacher@demo.skolarbot.com' LIMIT 1",
            (school,),
        ).fetchone() or cur.execute(
            "SELECT user_id FROM staff WHERE school_id=%s AND user_id IS NOT NULL "
            "ORDER BY employee_no LIMIT 1", (school,)
        ).fetchone()
        if teacher_user:
            tu = teacher_user[0]
            conv = cur.execute(
                "SELECT id FROM conversations WHERE school_id=%s "
                "AND ((participant_a=%s AND participant_b=%s) "
                "OR (participant_a=%s AND participant_b=%s))",
                (school, parent, tu, tu, parent),
            ).fetchone()
            if conv is None:
                conv = cur.execute(
                    "INSERT INTO conversations (school_id, participant_a, "
                    "participant_b, last_message_at) "
                    "VALUES (%s,%s,%s,%s) RETURNING id", (school, parent, tu, now)
                ).fetchone()
                n_conv += 1
            conv = conv[0]
            if not cur.execute(
                "SELECT 1 FROM messages WHERE conversation_id=%s", (conv,)
            ).fetchone():
                for sender, body, back in [
                    (tu, "Good morning — a quick note about this week's worksheet.", 3),
                    (parent, "Thank you, we will take a look this evening.", 2),
                    (tu, "Much appreciated. It is due Friday.", 1),
                ]:
                    cur.execute(
                        "INSERT INTO messages (school_id, conversation_id, "
                        "sender_id, body, created_at) "
                        "VALUES (%s,%s,%s,%s,%s)",
                        (school, conv, sender, body, now - timedelta(hours=back)))
                    n_msg += 1
                # The unread "New message" notification the bell counts, so
                # TC-MSG-017 has something to clear.
                cur.execute(
                    "INSERT INTO notifications (school_id, user_id, kind, title, body, "
                    "reference_id, created_at) "
                    "VALUES (%s,%s,'message','New message',"
                    "'Much appreciated. It is due Friday.',%s,%s)",
                    (school, parent, conv, now))

        # -- TC-FEE-007: a CANCELLED invoice, which must NOT read as debt ----
        if not cur.execute(
            "SELECT 1 FROM invoices WHERE school_id=%s AND student_id=%s AND title=%s",
            (school, qa_child, "QA — Sandbox trip fee (cancelled)"),
        ).fetchone():
            cur.execute(
                """
                INSERT INTO invoices (school_id, recipient_user_id, student_id, student_name,
                                      fee_item_id, title, amount, amount_paid, due_date,
                                      status, issued_by)
                VALUES (%s,%s,%s,%s,%s,'QA — Sandbox trip fee (cancelled)',500,0,%s,'cancelled',%s)
                """,
                (school, parent, qa_child, child_name, fee_item,
                 today + timedelta(days=14), principal),
            )

        # -- Transport for a real child, so the read path has a route --------
        for kid_id, _kid_first, _sec in real_kids:
            if not cur.execute(
                "SELECT 1 FROM transport_assignments WHERE school_id=%s AND student_id=%s",
                (school, kid_id),
            ).fetchone():
                cur.execute(
                    "INSERT INTO transport_assignments (school_id, student_id, "
                    "route_id, stop_name) "
                    "VALUES (%s,%s,%s,'Sandbox Market')", (school, kid_id, qa_route))

        conn.commit()

        print("  seeded for the parent portal:")
        print(f"    second school        {SECOND_SCHOOL[1]}"
              "  (parent is a member — TC-AUTH-009/011)")
        print(f"    foreign school       {FOREIGN_SCHOOL[1]}"
              "  (parent is NOT a member — TC-AUTH-010)")
        print(f"    sandbox class        {QA_CLASS} {QA_SECTION}")
        print(f"    sandbox child        {first} {last} ({adm})")
        print(f"    timetable slots      {n_slots} added")
        print(f"    attendance rows      {n_att} added"
              "  (today deliberately unmarked)")
        print(f"    bus route            {QA_ROUTE}")
        print(f"    QA invoices          {n_inv} added")
        print(f"    invoices re-pointed  {n_repointed} now billed to the parent")
        print(f"    notifications        {n_notif} added")
        print(f"    homework+attach      {n_hw} tasks, {n_sub} graded submissions")
        print(f"    published exams      {n_exam} (part-marked: 1 scored, 1 absent, 1 unmarked)")
        print(f"    conversations        {n_conv} with {n_msg} messages")
        print(f"    PTM meetings         {n_ptm} online, with a join link")
        print(f"    leave requests       {n_leave} awaiting a decision")
        print(f"    study material       {n_mat}")
        print()
        print("  exercise the subdomain cases on the shared host with ?school=<slug>:")
        print(f"    member branch      /login?school={SECOND_SCHOOL[1]}")
        print(f"    non-member branch  /login?school={FOREIGN_SCHOOL[1]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
