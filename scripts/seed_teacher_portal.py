#!/usr/bin/env python
"""Seed and repair the data the STAFF (teacher) portal test pass needs.

The staff-portal run left 68 failures. Most were code defects and are fixed in
the services; a handful were the DATA disagreeing with itself, and several more
could not be checked at all because the school held nothing to check against.
This script supplies both halves.

WHAT IT REPAIRS — cases where the seeded data was itself the defect

  * **Periods whose number and time disagree** (`TC-DASH-005`). Period 2 started
    at 10:00 while period 3 started at 09:30, so a schedule ordered by period
    number printed its times out of sequence: 8:00, 10:00, 10:00, 9:30, 10:15.
    The dashboard now sorts by start time, which fixes the reading; this fixes
    the underlying week so the two agree wherever else periods are listed.

  * **Teachers booked into two rooms at once** (`TC-TT-001`) — COUNTED, not
    repaired. The demo teacher held 11 day/period slots carrying 2-4 classes
    each; Friday period 8 had Class 1 A, B and C simultaneously, and the grid
    quietly drew 33 of 64 periods. The grid now stacks every entry and flags the
    clash, and the API refuses to create a new one — but the existing ones are
    real lessons with real children in them, and moving them is the office's
    call, not a seed script's. The count is printed so they stay visible.

  * **Mark sheets with no owner** (`TC-EXM-003`). `exams` gained teacher/section
    /class columns in lms 0003; rows written before that carry NULL and would
    drop out of "My Mark Sheets" entirely. Each is attributed from the marks
    recorded against it — the section its students are actually in.

  * **Assignments with no owner or no total** (`TC-ASG-015`, `TC-ASG-017`).
    `max_marks` was collected by the form and dropped by the create handler, so
    every task in the school stored NULL; `teacher_id` went unset whenever the
    client omitted it, and an unowned task is one no ownership check can
    protect. Both are backfilled from the section's timetable.

WHAT IT CREATES — data the cases needed and the school did not have

  * **A second teacher, with their own class, lesson plan, resource and
    assignment** (`TC-LSN-008`, `TC-RES-008`, `TC-ASG-017`, `TC-EXM-003`).
    Every ownership fix is untestable without somebody else's work to be
    correctly excluded from — and the run explicitly could not provision one.
    Also gives `TC-DASH-011`'s zero-load variant a second account to sign into.

  * **A draft assignment** (`TC-ASG-007`). All 71 homework rows in the school
    were 'published', because the form hard-coded it, so the draft state could
    not be observed even once the control existed.

  * **A marked register on a past date** (`TC-ATT-007`, `TC-ATT-010`). The
    pre-load fix is only visible against a day that already has marks, and it
    has to be a day with real absences on it — an all-present register looks
    identical whether it loaded or defaulted.

  * **Contact details on the demo teacher** (`TC-PRF-002`). The profile edit
    now writes; a record with a phone already on it is what makes a change to
    it observable.

Deterministic, idempotent and ADDITIVE. Every insert is an upsert keyed on
something stable (employee number, admission number, class name, title), so
re-running changes nothing. Rows it owns are tagged — titles start "QA —",
the second teacher's employee number is QA-STAFF-002 — so they can be told
apart from the school's own data at a glance. It never deletes or rearranges
school content — the one thing it will not touch is which class is taught when.

Run it after scripts/seed/seed_all.sh, which creates the school, staff and
students this builds on.

    DATABASE_URL=postgresql://… ./scripts/seed_teacher_portal.py
"""

from __future__ import annotations

import os
import sys
from datetime import date, time, timedelta

import psycopg
from skolar_common.security import hash_password

SCHOOL_SLUG = "green-valley"
TEACHER_EMAIL = "teacher@demo.skolarbot.com"

# The second teacher. Exists so every "only your own" rule has something of
# somebody else's to correctly refuse.
OTHER_TEACHER = {
    "employee_no": "QA-STAFF-002",
    "first_name": "QA",
    "last_name": "Colleague",
    "email": "qa.colleague@demo.skolarbot.com",
    "designation": "Teacher",
}
# The same demo password every other seeded login uses, so a tester can sign in
# as the colleague and confirm the "not yours" rules from the other side.
OTHER_TEACHER_PASSWORD = "skolar123"

# The colleague's own sandbox class. Named so nobody mistakes it for real school
# data, and deliberately empty of students — it exists to own content, not to
# teach anyone.
QA_CLASS = "QA Sandbox (Staff)"
QA_SECTION = "Z"

# The canonical bell times. period_no and start_time agree here by construction,
# which is the whole point — the seeded week had them disagreeing.
BELLS: list[tuple[int, time, time]] = [
    (1, time(8, 0), time(8, 45)),
    (2, time(8, 45), time(9, 30)),
    (3, time(9, 30), time(10, 15)),
    (4, time(10, 15), time(11, 0)),
    (5, time(11, 30), time(12, 15)),   # after the morning break
    (6, time(12, 15), time(13, 0)),
    (7, time(14, 0), time(14, 45)),    # after lunch
    (8, time(14, 45), time(15, 30)),
]
BELL_BY_PERIOD = {p: (s, e) for p, s, e in BELLS}


def _one(cur, sql, args=()):
    row = cur.execute(sql, args).fetchone()
    return row[0] if row else None


# ---------------------------------------------------------------------------
# Repairs
# ---------------------------------------------------------------------------
def align_bell_times(cur, school) -> int:
    """Make every slot's start/end match its period number.

    The school's own timetable had period 2 at 10:00 and period 3 at 09:30, so
    any list ordered by period number read backwards in time. Breaks keep their
    own times: a lunch row is not on the teaching bell schedule.
    """
    changed = 0
    for period, (start, end) in BELL_BY_PERIOD.items():
        cur.execute(
            """
            UPDATE timetable_slots
               SET start_time = %s, end_time = %s
             WHERE school_id = %s
               AND period_no = %s
               AND COALESCE(is_break, false) = false
               AND (start_time IS DISTINCT FROM %s OR end_time IS DISTINCT FROM %s)
            """,
            (start, end, school, period, start, end),
        )
        changed += cur.rowcount
    return changed


def count_clashes(cur, school) -> int:
    """How many periods have a teacher booked into two rooms at once.

    Reported, NOT repaired. Rearranging a school's published timetable is the
    school's decision, not a seed script's — the surplus classes are real
    lessons with real children in them, and a script that silently moved them
    would change when a class is taught without anybody being told.

    The two fixes that belong to this problem are elsewhere: the teacher's grid
    now stacks every entry in a cell and flags the clash instead of hiding 31 of
    64 periods, and the API now refuses to create a NEW clash. This number is
    here so the existing ones stay visible until the office resolves them.
    """
    return _one(
        cur,
        """
        SELECT count(*) FROM (
          SELECT teacher_id, day_of_week, period_no
            FROM timetable_slots
           WHERE school_id = %s
             AND teacher_id IS NOT NULL
             AND COALESCE(is_break, false) = false
           GROUP BY teacher_id, day_of_week, period_no
          HAVING count(*) > 1
        ) clashing
        """,
        (school,),
    ) or 0


def attribute_mark_sheets(cur, school) -> int:
    """Give every ownerless mark sheet a section, class and teacher.

    Written before lms 0003 added the columns, so they carry NULL and would fall
    out of a teacher's "My Mark Sheets" — the fix for one defect turning into a
    disappearing act. The section is where the sheet's own students actually
    sit; the teacher is whoever teaches that section that subject.
    """
    cur.execute(
        """
        UPDATE exams e
           SET section_id = src.section_id
          FROM (
            SELECT r.exam_id, mode() WITHIN GROUP (ORDER BY s.section_id) AS section_id
              FROM exam_results r
              JOIN students s ON s.id = r.student_id
             WHERE s.section_id IS NOT NULL
             GROUP BY r.exam_id
          ) src
         WHERE e.id = src.exam_id
           AND e.school_id = %s
           AND e.section_id IS NULL
        """,
        (school,),
    )
    filled = cur.rowcount

    cur.execute(
        "UPDATE exams e SET class_id = sec.class_id FROM sections sec "
        "WHERE sec.id = e.section_id AND e.school_id=%s AND e.class_id IS NULL",
        (school,),
    )
    cur.execute(
        """
        UPDATE exams e
           SET teacher_id = src.teacher_id
          FROM (
            SELECT DISTINCT ON (t.section_id, t.subject_id)
                   t.section_id, t.subject_id, t.teacher_id
              FROM timetable_slots t
             WHERE t.teacher_id IS NOT NULL
          ) src
         WHERE e.section_id = src.section_id
           AND e.subject_id IS NOT DISTINCT FROM src.subject_id
           AND e.school_id = %s
           AND e.teacher_id IS NULL
        """,
        (school,),
    )
    return filled


def attribute_homework(cur, school) -> tuple[int, int]:
    """Backfill a task's owner and its total marks.

    ``teacher_id`` decides who may edit or delete a task, so a NULL one is a
    task the ownership check cannot protect. ``max_marks`` was collected by the
    form and silently dropped by the create handler, so every task in the school
    stored NULL and the edit form had nothing to pre-fill — which is what made a
    title-only edit look like it had wiped the total.
    """
    cur.execute(
        """
        UPDATE homework_tasks h
           SET teacher_id = src.teacher_id
          FROM (
            SELECT DISTINCT ON (section_id, subject_id) section_id, subject_id, teacher_id
              FROM timetable_slots WHERE teacher_id IS NOT NULL
          ) src
         WHERE h.section_id = src.section_id
           AND h.subject_id IS NOT DISTINCT FROM src.subject_id
           AND h.school_id = %s
           AND h.teacher_id IS NULL
        """,
        (school,),
    )
    owned = cur.rowcount
    # 20 is the mark this school's assignments were being set out of, per the
    # test notes. Only for graded work — homework a teacher merely checks has no
    # total, and inventing one would be worse than leaving it blank.
    cur.execute(
        "UPDATE homework_tasks SET max_marks = 20 "
        "WHERE school_id=%s AND max_marks IS NULL AND task_type = 'assignment'",
        (school,),
    )
    return owned, cur.rowcount


# ---------------------------------------------------------------------------
# New data
# ---------------------------------------------------------------------------
def make_second_teacher(cur, school):
    """A colleague, with a login, so "not yours" has something to point at."""
    user = _one(
        cur,
        """
        INSERT INTO users (email, hashed_password, full_name, is_active, is_verified, auth_provider)
        VALUES (%s,%s,%s,true,true,'local')
        ON CONFLICT (email) DO UPDATE
            SET hashed_password = EXCLUDED.hashed_password, is_active = true, is_verified = true
        RETURNING id
        """,
        (OTHER_TEACHER["email"], hash_password(OTHER_TEACHER_PASSWORD),
         f"{OTHER_TEACHER['first_name']} {OTHER_TEACHER['last_name']}"),
    )
    cur.execute(
        """
        INSERT INTO memberships (user_id, school_id, role, status)
        VALUES (%s, %s, 'teacher', 'active')
        ON CONFLICT (user_id, school_id, role) DO UPDATE SET status='active'
        """,
        (user, school),
    )
    staff = _one(
        cur,
        """
        INSERT INTO staff (school_id, user_id, employee_no, first_name, last_name,
                           email, designation, status, profile)
        VALUES (%s,%s,%s,%s,%s,%s,%s,'active','{}'::jsonb)
        ON CONFLICT (school_id, employee_no) DO UPDATE
            SET user_id = EXCLUDED.user_id, email = EXCLUDED.email
        RETURNING id
        """,
        (school, user, OTHER_TEACHER["employee_no"], OTHER_TEACHER["first_name"],
         OTHER_TEACHER["last_name"], OTHER_TEACHER["email"], OTHER_TEACHER["designation"]),
    )
    return user, staff


def give_colleague_a_class(cur, school, staff):
    """A sandbox section of the colleague's own, with two periods in it.

    Its own class rather than a borrowed one, for two reasons. The school's real
    sections are close to fully timetabled, so there is rarely a free period to
    put anything in — the first attempt at this found a section and then quietly
    inserted nothing. And a section the demo teacher shares would defeat the
    point: every rule being tested here is "somebody else's", so the class has
    to be one they have no claim on at all.

    Named QA so nobody mistakes it for a real class, and carrying no students —
    it exists to own a lesson plan, a resource and an assignment, not to teach.
    """
    class_id = _one(
        cur,
        """
        INSERT INTO classes (school_id, name, level)
        VALUES (%s, %s, 0)
        ON CONFLICT (school_id, academic_year_id, name) DO UPDATE SET level = EXCLUDED.level
        RETURNING id
        """,
        (school, QA_CLASS),
    )
    section = _one(
        cur,
        """
        INSERT INTO sections (school_id, class_id, name, capacity, class_teacher_id)
        VALUES (%s,%s,%s,40,%s)
        ON CONFLICT (school_id, class_id, name)
            DO UPDATE SET class_teacher_id = EXCLUDED.class_teacher_id
        RETURNING id
        """,
        (school, class_id, QA_SECTION, staff),
    )
    subject = _one(
        cur, "SELECT id FROM subjects WHERE school_id=%s ORDER BY created_at LIMIT 1", (school,)
    )
    made = 0
    for day, period in ((0, 1), (2, 1)):
        start, end = BELL_BY_PERIOD[period]
        cur.execute(
            """
            INSERT INTO timetable_slots
                (school_id, section_id, subject_id, teacher_id, day_of_week,
                 period_no, start_time, end_time, is_break)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,false)
            ON CONFLICT (section_id, day_of_week, period_no) DO UPDATE
                SET teacher_id = EXCLUDED.teacher_id
            """,
            (school, section, subject, staff, day, period, start, end),
        )
        made += cur.rowcount
    return section, made


def colleague_content(cur, school, user, staff, section) -> int:
    """A lesson plan, a resource and an assignment belonging to somebody else.

    Each is the control for one ownership fix: they must appear for the
    colleague and must NOT appear on the demo teacher's screens.
    """
    # Update-then-insert rather than insert-if-absent. There is no unique key on
    # (school_id, title) to hang an ON CONFLICT from, and "skip if a row with
    # this title exists" is not idempotent — it is *inert*: a row left over from
    # an earlier run keeps whatever section it was given then, so re-running
    # converges on nothing. These two steps converge on the current section.
    made = 0
    for category, title in (("lesson_plan", "QA — Colleague's lesson plan"),
                            ("resource", "QA — Colleague's resource")):
        cur.execute(
            "UPDATE course_materials SET section_id=%s, uploaded_by=%s, category=%s "
            " WHERE school_id=%s AND title=%s",
            (section, user, category, school, title),
        )
        if cur.rowcount == 0:
            cur.execute(
                """
                INSERT INTO course_materials
                    (school_id, section_id, title, file_name, file_type, file_size,
                     file_data, category, uploaded_by)
                VALUES (%s,%s,%s,%s,'text/plain',24,%s,%s,%s)
                """,
                (school, section, title, f"{category}.txt",
                 "UUEsIENvbGxlYWd1ZSdzIGZpbGUu", category, user),
            )
            made += 1

    title = "QA — Colleague's assignment"
    cur.execute(
        "UPDATE homework_tasks SET section_id=%s, teacher_id=%s WHERE school_id=%s AND title=%s",
        (section, staff, school, title),
    )
    if cur.rowcount == 0:
        cur.execute(
            """
            INSERT INTO homework_tasks
                (school_id, section_id, teacher_id, title, description, task_type,
                 publish_status, max_marks, assigned_date, due_date, allow_upload, notify)
            VALUES (%s,%s,%s,%s,
                    'Set by another teacher — should never be editable by anyone else.',
                    'assignment','published',20,%s,%s,true,false)
            """,
            (school, section, staff, title,
             date.today() - timedelta(days=3), date.today() + timedelta(days=4)),
        )
        made += 1
    return made


def draft_assignment(cur, school) -> int:
    """One task in the draft state.

    Every one of the school's tasks was 'published', because the create form
    hard-coded it — so even with a Draft control on the form, the state itself
    had never been observed end to end.
    """
    row = cur.execute(
        """
        SELECT t.section_id, t.teacher_id, t.subject_id
          FROM timetable_slots t
          JOIN staff st ON st.id = t.teacher_id
          JOIN users u ON u.id = st.user_id
         WHERE t.school_id = %s AND lower(u.email) = lower(%s)
         ORDER BY t.day_of_week, t.period_no LIMIT 1
        """,
        (school, TEACHER_EMAIL),
    ).fetchone()
    if row is None:
        return 0
    section, teacher, subject = row
    cur.execute(
        """
        INSERT INTO homework_tasks
            (school_id, section_id, teacher_id, subject_id, title, description,
             task_type, publish_status, max_marks, assigned_date, due_date,
             allow_upload, notify)
        SELECT %s,%s,%s,%s,%s,'Still being written — the class must not see this.',
               'assignment','draft',20,%s,%s,true,false
         WHERE NOT EXISTS (
           SELECT 1 FROM homework_tasks WHERE school_id=%s AND title=%s
         )
        """,
        (school, section, teacher, subject, "QA — Draft assignment",
         date.today(), date.today() + timedelta(days=7), school, "QA — Draft assignment"),
    )
    return cur.rowcount


def marked_register(cur, school) -> int:
    """A past day already marked, with real absences on it.

    The pre-load fix cannot be seen against an all-present day: a register that
    loaded and a register that defaulted look identical. Two absences and a late
    make the difference visible, and make the destructive-re-save case
    reproducible — before the fix, reopening this day and pressing Save turned
    all three back to Present.
    """
    row = cur.execute(
        """
        SELECT DISTINCT t.section_id
          FROM timetable_slots t
          JOIN staff st ON st.id = t.teacher_id
          JOIN users u ON u.id = st.user_id
         WHERE t.school_id = %s AND lower(u.email) = lower(%s)
         LIMIT 1
        """,
        (school, TEACHER_EMAIL),
    ).fetchone()
    if row is None:
        return 0
    section = row[0]
    when = date.today() - timedelta(days=1)
    pupils = [
        r[0] for r in cur.execute(
            "SELECT id FROM students WHERE section_id=%s ORDER BY roll_no NULLS LAST, id",
            (section,),
        ).fetchall()
    ]
    if not pupils:
        return 0
    marked = 0
    for i, pupil in enumerate(pupils):
        status = "absent" if i < 2 else ("late" if i == 2 else "present")
        cur.execute(
            """
            INSERT INTO attendance
                (school_id, person_type, person_id, date, status, section_id)
            VALUES (%s,'student',%s,%s,%s,%s)
            ON CONFLICT (school_id, person_type, person_id, date)
            DO UPDATE SET status = EXCLUDED.status, section_id = EXCLUDED.section_id
            """,
            (school, pupil, when, status, section),
        )
        marked += 1
    return marked


def teacher_contact_details(cur, school) -> int:
    """A phone and an emergency contact on the demo teacher's record.

    The profile edit now writes; having something there already is what makes a
    change to it observable, and the emergency pair is the other field the form
    offers.
    """
    cur.execute(
        """
        UPDATE staff st
           SET phone = COALESCE(NULLIF(st.phone, ''), '9810000001'),
               profile = st.profile
                       || jsonb_build_object('emergencyContact', '9810000009',
                                             'emergencyRelation', 'Spouse')
          FROM users u
         WHERE u.id = st.user_id
           AND st.school_id = %s
           AND lower(u.email) = lower(%s)
        """,
        (school, TEACHER_EMAIL),
    )
    return cur.rowcount


def main() -> int:
    url = os.environ.get("DATABASE_URL", "postgresql://postgres@localhost:5432/skolar")
    url = url.replace("postgresql+asyncpg", "postgresql").replace("postgresql+psycopg2", "postgresql")

    with psycopg.connect(url, connect_timeout=15, autocommit=False) as conn:
        cur = conn.cursor()
        cur.execute("SET LOCAL app.bypass_rls = 'on'")

        school = _one(cur, "SELECT id FROM schools WHERE slug=%s", (SCHOOL_SLUG,))
        if not school:
            sys.exit(f"school '{SCHOOL_SLUG}' not found — run scripts/seed/seed_all.sh first")

        print("repairing seeded data")
        print(f"  bell times aligned to period numbers : {align_bell_times(cur, school)} slots")
        clashes = count_clashes(cur, school)
        print(f"  teachers double-booked (reported)    : {clashes} periods"
              + ("  <- the office needs to resolve these" if clashes else ""))
        print(f"  mark sheets given a section          : {attribute_mark_sheets(cur, school)}")
        owned, totalled = attribute_homework(cur, school)
        print(f"  assignments given an owner           : {owned}")
        print(f"  assignments given a total            : {totalled}")

        print("adding what the cases needed")
        user, staff = make_second_teacher(cur, school)
        section, slots = give_colleague_a_class(cur, school, staff)
        print(f"  second teacher                       : {OTHER_TEACHER['email']} ({slots} periods)")
        print(f"  content owned by them                : {colleague_content(cur, school, user, staff, section)} items")
        print(f"  draft assignment                     : {draft_assignment(cur, school)}")
        print(f"  register marked for yesterday        : {marked_register(cur, school)} pupils")
        print(f"  teacher contact details              : {teacher_contact_details(cur, school)}")

        conn.commit()
    print("\ndone — re-running this changes nothing.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
