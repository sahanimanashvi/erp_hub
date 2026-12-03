"""QA fixtures for Communication, Website and Configuration (sections 20-21).

Idempotent and additive: every row is prefixed ``QA-`` and matched on that
prefix, so re-running updates in place and never touches a school's own notices,
templates or albums.

What it puts in place, and why each case needs it:

* **Three audience notices** (``QA-K Notice for Students / Parents /
  Employees``) — TC-COM-004 proves each audience sees only its own, which needs
  one notice per audience sitting inside its display window.
* **A future-start and an expired notice** — TC-COM-005 checks the validity
  window, so there has to be one notice that has not started and one that has
  finished.
* **Fourteen ``QA-K Pager Notice NN``** — TC-COM-006 pages the Notice Board ten
  at a time; a second page needs more than ten rows to page to.
* **SMS / e-mail / system SMS templates** — the send screens read the school's
  saved templates (Student, Employee and WhatsApp Communication all offer them),
  so TC-COM-008/011 and TC-CFG-003/005 need at least one of each to exist.
* **A service request and an invitee** — TC-COM-021 changes a request's status
  and TC-COM-022 adds to an existing guest list; both want a row already there.
* **A gallery album** — TC-COM-018 uploads a photograph *into an album*.
* **A website with a home page and two more in the menu** — TC-COM-024 reorders
  a menu item, which needs at least two to reorder, and TC-COM-025 edits a
  page's content and publishes it, which the site refuses without a home page.
  Requires the erp-service site-CMS migrations (0032..0037, the second alembic
  head) to have been applied; the seed skips this section if the tables are
  absent rather than failing the whole fixture.
* **One online class for Class 10 A, taught by the demo teacher** — TC-CFG-016
  follows a scheduled class into the student and teacher portals, so the row
  must point at the section behind ``student@demo`` and the staff record behind
  ``teacher@demo``. Always dated tomorrow, since a past class is refused.
* **Notification and dashboard configuration documents** — TC-CFG-008 and
  TC-CFG-009 toggle a setting that must have somewhere to have been saved from;
  the defaults here are "everything on", which is what an unconfigured school
  behaves like.

Deliberately NOT seeded: outbound_messages rows. The send log is what the cases
produce, and pre-filling it would make "did this send arrive?" unanswerable.
"""

from __future__ import annotations

import json
from datetime import date, timedelta

import psycopg

# Audience notices — (title, audience_value or None for school-wide).
AUDIENCE_NOTICES = [
    ("QA-K Notice for Students", "student",
     "Students: the inter-house quiz is on Friday. Report to the auditorium by 9:00 a.m."),
    ("QA-K Notice for Parents", "parent",
     "Parents: the term II fee window opens on Monday and closes on the 15th."),
    ("QA-K Notice for Employees", "staff",
     "Employees: staff briefing in the staff room at 3:30 p.m. every Thursday this month."),
]

# Enough notices that the ten-per-page list has a second page to move to.
PAGER_NOTICES = 14

SMS_TEMPLATES = [
    {"name": "QA-K Fee Reminder", "dlt": "1107160000000QAK01",
     "smsBody": ("Dear parent, the Term II fee for {student_name} of {class} is due on "
                 "{due_date}. Kindly pay online through the parent portal to avoid a late "
                 "fee. Thank you - Green Valley School office."),
     "sampleBody": "", "enabled": True},
    {"name": "QA-K Holiday Notice", "dlt": "1107160000000QAK02",
     "smsBody": "The school will remain closed on {date} on account of {reason}. - Green Valley School",
     "sampleBody": "", "enabled": True},
]

EMAIL_TEMPLATES = [
    {"name": "QA-K Result Published", "subject": "Result for {student_name} — {exam_name}",
     "fromEmail": "office@greenvalley.edu", "ccEmail": "", "bccEmail": "",
     "body": ("Dear {guardian_name},\n\nThe result of {student_name} ({class}/{section}) for "
              "{exam_name} has been published. Percentage: {percentage}%.\n\nGreen Valley School"),
     "enabled": True},
]

SYSTEM_SMS_TEMPLATES = [
    {"name": "Fee Payment", "dlt": "1107160000000SYS01",
     "smsBody": "Fee of Rs {amount} received for {student_name}. Receipt {receipt_no}.",
     "sample": "Fee of Rs {amount} received for {student_name}. Receipt {receipt_no}.",
     "enabled": True},
]

SERVICE_REQUESTS = [
    {"title": "QA-K Projector bulb in Class 10-A", "category": "IT",
     "requested_by": "QA-K Class teacher", "status": "Open"},
]

INVITEES = [
    {"name": "QA-K Dr Anita Rao", "event": "QA-K Annual Day", "contact": "9800000401",
     "rsvp": "Invited"},
]

GALLERY_ALBUMS = [
    {"album": "QA-K Annual Day 2026", "category": "Events", "date": "2026-09-01", "photos": 0},
]

# "Everything on" — the state an unconfigured school already behaves like, so
# the fixture changes nothing until a case turns something off.
NOTIFICATION_CONFIG = {
    "events": {
        "admission": True,
        "fee_payment": True,
        "attendance": True,
        "exam_result": True,
        "holiday": True,
        "announcement": True,
    },
    "absentSmsTime": "15:10",
}

DASHBOARD_CONFIG = {
    "widgets": {
        "students": True,
        "staff": True,
        "attendance": True,
        "fees": True,
        "notices": True,
        "admissions": True,
    },
}


def _principal_id(cur, school_id: str) -> str:
    cur.execute(
        "SELECT user_id FROM memberships WHERE school_id = %s AND role = 'principal' "
        "ORDER BY created_at LIMIT 1",
        (school_id,),
    )
    row = cur.fetchone()
    if row is None:
        raise RuntimeError("no principal membership for this school — seed the school first")
    return str(row[0])


def _notice(cur, school_id: str, author_id: str, title: str, body: str,
            audience_value: str | None, starts_on, ends_on) -> None:
    """Upsert one announcement, identified by its title.

    Announcements have no natural key; the title is what the Notice Board shows
    and what a case looks for, so it is the identity here.
    """
    audience_type = "role" if audience_value else "school"
    cur.execute(
        "SELECT id FROM announcements WHERE school_id = %s AND title = %s LIMIT 1",
        (school_id, title),
    )
    row = cur.fetchone()
    if row:
        cur.execute(
            "UPDATE announcements SET body = %s, audience_type = %s, audience_value = %s, "
            "starts_on = %s, ends_on = %s, updated_at = now() WHERE id = %s",
            (body, audience_type, audience_value, starts_on, ends_on, row[0]),
        )
    else:
        cur.execute(
            "INSERT INTO announcements (school_id, author_id, title, body, audience_type, "
            "audience_value, starts_on, ends_on) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            (school_id, author_id, title, body, audience_type, audience_value, starts_on, ends_on),
        )


def _record(cur, school_id: str, module: str, key_field: str, key: str, data: dict) -> None:
    """Upsert one module_records row, identified by a field inside its JSON."""
    cur.execute(
        "SELECT id FROM module_records WHERE school_id = %s AND module = %s AND data ->> %s = %s LIMIT 1",
        (school_id, module, key_field, key),
    )
    row = cur.fetchone()
    if row:
        cur.execute("UPDATE module_records SET data = %s, updated_at = now() WHERE id = %s",
                    (json.dumps(data), row[0]))
    else:
        cur.execute(
            "INSERT INTO module_records (school_id, module, data) VALUES (%s, %s, %s)",
            (school_id, module, json.dumps(data)),
        )


def _setting(cur, school_id: str, key: str, value: dict) -> None:
    """Seed a school-settings document only if it is missing.

    Never overwritten: these are the documents the Configuration cases SAVE to,
    and re-running the seed must not undo a toggle a tester just made.
    """
    cur.execute(
        "SELECT id FROM school_settings WHERE school_id = %s AND key = %s LIMIT 1",
        (school_id, key),
    )
    if cur.fetchone() is None:
        cur.execute(
            "INSERT INTO school_settings (school_id, key, value) VALUES (%s, %s, %s)",
            (school_id, key, json.dumps(value)),
        )


SITE_PAGES = [
    # slug, title, nav label, sort order, is_home, heading, sub, body
    ("home", "Home", "Home", 0, True, "Welcome to Green Valley School",
     "Learning that lasts a lifetime",
     "Green Valley School has taught the children of this town since 1974."),
    ("about-us", "About Us", "About Us", 1, False, "About Green Valley",
     "Our story, our people", "Founded in 1974 and grown to 361 pupils across 17 classes."),
    ("admissions", "Admissions", "Admissions", 2, False, "Admissions",
     "Joining Green Valley", "Applications for the 2027-28 session open in November."),
]


def _site(cur, school_id: str) -> None:
    """A published website with a home page — the fixture the Website cases need.

    Skipped when the site-CMS tables are absent: those migrations sit on a second
    alembic head in erp-service, and a fixture must not fail the rest of the seed
    over a module that has not been migrated yet.
    """
    cur.execute("SELECT to_regclass('public.site_settings')")
    if cur.fetchone()[0] is None:
        return
    cur.execute("SELECT school_id FROM site_settings WHERE school_id = %s", (school_id,))
    if cur.fetchone() is None:
        cur.execute(
            "INSERT INTO site_settings (school_id, template_key, theme, content, status) "
            "VALUES (%s, 'heritage', '{}'::jsonb, %s, 'draft')",
            (school_id, json.dumps({"profile.name": "Green Valley School"})),
        )
    for slug, title, nav, order, is_home, heading, sub, body in SITE_PAGES:
        content = json.dumps({"hero": {"heading": heading, "sub": sub}, "body": body})
        cur.execute(
            "SELECT id FROM site_pages WHERE school_id = %s AND slug = %s AND parent_id IS NULL",
            (school_id, slug),
        )
        row = cur.fetchone()
        if row:
            cur.execute(
                "UPDATE site_pages SET title = %s, nav_label = %s, sort_order = %s, "
                "is_home = %s, show_in_nav = true, updated_at = now() WHERE id = %s",
                (title, nav, order, is_home, row[0]),
            )
        else:
            cur.execute(
                "INSERT INTO site_pages (school_id, slug, title, nav_label, sort_order, "
                "is_home, show_in_nav, content, sections, seo, status) "
                "VALUES (%s, %s, %s, %s, %s, %s, true, %s, '[]'::jsonb, '{}'::jsonb, 'draft')",
                (school_id, slug, title, nav, order, is_home, content),
            )


ONLINE_CLASS_TITLE = "QA-K Live revision — Class 10 A"


def _online_class(cur, school_id: str, today: date) -> None:
    """One online class the whole cross-portal case hangs off.

    TC-CFG-016 asks that a class scheduled in the principal portal reaches BOTH
    the student sitting in that section and the teacher taking it, so the row
    has to point at people who actually exist: the section behind
    ``student@demo.skolarbot.com`` and the staff record behind
    ``teacher@demo.skolarbot.com``. Anything invented here would still list in
    the principal's own screen and prove nothing in the other two portals.

    Dated tomorrow, and re-dated tomorrow every run: the API refuses a class in
    the past, and a fixture that goes stale would leave the case checking a
    class filed as already finished.
    """
    cur.execute(
        "SELECT s.section_id, sec.class_id, c.name, sec.name "
        "FROM students s JOIN users u ON u.id = s.user_id "
        "JOIN sections sec ON sec.id = s.section_id JOIN classes c ON c.id = sec.class_id "
        "WHERE s.school_id = %s AND u.email = 'student@demo.skolarbot.com' LIMIT 1",
        (school_id,),
    )
    row = cur.fetchone()
    if row is None:      # no demo student on this school — nothing to schedule for
        return
    section_id, class_id, class_name, section_name = row

    cur.execute(
        "SELECT st.id, st.first_name, st.last_name, st.employee_no FROM staff st "
        "JOIN users u ON u.id = st.user_id "
        "WHERE st.school_id = %s AND u.email = 'teacher@demo.skolarbot.com' LIMIT 1",
        (school_id,),
    )
    teacher = cur.fetchone()
    if teacher is None:
        return
    teacher_id, first, last, emp_no = teacher
    teacher_name = " ".join(x for x in (first, last) if x)
    if emp_no:
        teacher_name = f"{teacher_name} ({emp_no})"

    cur.execute(
        "SELECT id, name FROM academic_years WHERE school_id = %s ORDER BY start_date DESC LIMIT 1",
        (school_id,),
    )
    year = cur.fetchone() or (None, "")

    cur.execute(
        "SELECT id FROM subjects WHERE school_id = %s AND (class_id = %s OR class_id IS NULL) "
        "ORDER BY name LIMIT 1",
        (school_id, class_id),
    )
    subject = cur.fetchone()

    cur.execute(
        "SELECT id FROM users WHERE email = 'principal@greenvalley.edu' LIMIT 1",
    )
    author = cur.fetchone()

    when = today + timedelta(days=1)
    cur.execute(
        "SELECT id FROM online_classes WHERE school_id = %s AND title = %s LIMIT 1",
        (school_id, ONLINE_CLASS_TITLE),
    )
    existing = cur.fetchone()
    if existing:
        cur.execute(
            "UPDATE online_classes SET class_date = %s, section_id = %s, class_id = %s, "
            "teacher_id = %s, teacher_name = %s, updated_at = now() WHERE id = %s",
            (when, section_id, class_id, teacher_id, teacher_name, existing[0]),
        )
        return
    cur.execute(
        "INSERT INTO online_classes (school_id, title, academic_year_id, class_id, section_id, "
        "subject_id, teacher_id, session_name, class_name, section_name, subject_name, "
        "teacher_name, class_date, start_time, end_time, created_by) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, '10:00', '11:00', %s)",
        (school_id, ONLINE_CLASS_TITLE, year[0], class_id, section_id,
         subject[0] if subject else None, teacher_id, year[1], class_name,
         f"Section {section_name}", "", teacher_name, when,
         author[0] if author else None),
    )


def run(conn: psycopg.Connection, school_id: str) -> None:
    today = date.today()
    with conn.cursor() as cur:
        author = _principal_id(cur, school_id)

        # --- notices: one per audience, inside the window ---
        for title, audience, body in AUDIENCE_NOTICES:
            _notice(cur, school_id, author, title, body, audience,
                    today - timedelta(days=1), today + timedelta(days=30))

        # --- notices outside their window, for the validity-window case ---
        _notice(cur, school_id, author, "QA-K Notice Future Window",
                "This notice is scheduled and should not be visible to its audience yet.",
                "student", today + timedelta(days=14), today + timedelta(days=21))
        _notice(cur, school_id, author, "QA-K Notice Expired Window",
                "This notice has finished and should no longer be visible to its audience.",
                "student", today - timedelta(days=20), today - timedelta(days=10))

        # --- enough notices to page through ---
        for n in range(1, PAGER_NOTICES + 1):
            _notice(cur, school_id, author, f"QA-K Pager Notice {n:02d}",
                    f"Filler notice {n:02d} so the notice list has more than one page.",
                    None, today - timedelta(days=1), today + timedelta(days=60))

        # --- configuration templates the send screens offer ---
        for t in SMS_TEMPLATES:
            _record(cur, school_id, "cfg-sms-template", "name", t["name"],
                    {**t, "createDate": today.isoformat()})
        for t in EMAIL_TEMPLATES:
            _record(cur, school_id, "cfg-email-template", "name", t["name"],
                    {**t, "createDate": today.isoformat()})
        for t in SYSTEM_SMS_TEMPLATES:
            _record(cur, school_id, "cfg-system-sms-template", "name", t["name"],
                    {**t, "createDate": today.isoformat()})

        # --- rows the list screens act on ---
        for r in SERVICE_REQUESTS:
            _record(cur, school_id, "service-requests", "title", r["title"], r)
        for r in INVITEES:
            _record(cur, school_id, "invitees", "name", r["name"], r)
        for r in GALLERY_ALBUMS:
            _record(cur, school_id, "gallery", "album", r["album"], r)

        # --- configuration documents ---
        _site(cur, school_id)

        _setting(cur, school_id, "notification-config", NOTIFICATION_CONFIG)
        _setting(cur, school_id, "dashboard-config", DASHBOARD_CONFIG)

        # --- the online class the student and teacher portals have to show ---
        _online_class(cur, school_id, today)

