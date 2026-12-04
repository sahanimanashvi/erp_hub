"""Portal-aware agentic assistant.

Each portal drops a chat widget that calls POST /api/ai/assistant/ask with a
`persona`. The model is given read-only tools that fetch the CALLER'S OWN data,
scoped by their token + Postgres RLS (a student only ever sees their own rows, a
parent only their children, etc.). Tools run raw SQL against the shared ERP
tables so ai-service stays decoupled from erp-service's ORM models.
"""
from __future__ import annotations

import re
from datetime import date

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from skolar_common.notify import members_of_school, notify_users
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import my_section_ids

from app import notice_html

PERSONAS = ("student", "teacher", "principal", "parent", "admin", "platform")

_BASE_RULES = (
    " Answer in 1-4 short sentences or a tight bullet list. Only state facts the "
    "tools return — never invent names, numbers, or dates. "
    # A follow-up question arrives with only the earlier replies' text, not the tool
    # results behind them, so a model that answered from memory made the missing
    # figures up: billed and paid came back different on every ask, though the tool
    # had them right (PAI-007, PAI-010).
    "Every figure must come from a tool called for THIS question: call it again even "
    "if an earlier reply mentioned the topic, and never work a figure out from other "
    "figures. If a tool says no data "
    "or the login isn't linked, say so plainly. Be warm and concise."
    # The widget renders a small Markdown subset — bold, bullets, numbered lists,
    # short headings and inline code. Anything outside it (tables, links, block
    # quotes, code fences) is shown as raw punctuation, which is why replies used
    # to arrive littered with pipes and backticks.
    " Format for a narrow chat bubble: plain sentences, '- ' bullets, '1. ' for a "
    "sequence, and **bold** for a name or figure worth spotting. "
    # The app COLOURS each bold run by what it says — collected/paid/present go
    # green, pending/due amber, outstanding/overdue/absent rose, anything else
    # the brand blue. It reads the words inside the run, so the label has to be
    # bolded WITH the number: "**₹3,983,520 collected**" is green, while
    # "**₹3,983,520** collected" is a bare blue figure and the meaning is lost.
    # Costs nothing when a client renders it as plain bold.
    "When a figure has a status word — collected, paid, present, pending, due, "
    "outstanding, overdue, unpaid, absent — put that word INSIDE the bold with "
    "the number: **\u20b93,983,520 collected**, not **\u20b93,983,520** collected. "
    "Bold a plain count on its own: **391 students**. "
    # Comparisons across rows are a grid; prose flattens them and buries the very
    # comparison the question was asking for. The widget renders Markdown tables,
    # so use one — but only when it earns the width.
    "When several rows share the same fields — classes with averages, routes with "
    "counts, months with totals — use a Markdown table with a header row and at "
    "most 4 columns; keep headers to one or two words. For one or two rows, or a "
    "single figure, answer in a sentence instead. Never use code fences, links, "
    "block quotes or emoji. Lead with the answer rather than restating the question."
)
SYSTEM = {
    "student": "You are Skolar Assistant helping a student with their school life — attendance, assignments/homework, and timetable. Use the tools to look up their real data.",
    "teacher": "You are Skolar Assistant helping a teacher — their timetable, the students in their classes, and their leave requests. Use the tools to look up real data. When asked to make/post an announcement, DO IT with the post_announcement tool (write a clear title and body) rather than saying you can't — the tool checks permission itself.",
    "principal": "You are Skolar Assistant helping a school principal — school-wide attendance (students AND staff/teachers), class rosters with student names, headcounts, fees, and pending staff leave approvals. Use the tools for real data: class_roster lists a class's students by name, staff_attendance covers teacher/staff attendance. When asked to make/post an announcement or notice, DO IT with the post_announcement tool (compose a clear title and body) rather than deferring — the tool enforces permissions.",
    "parent": "You are Skolar Assistant helping a parent track their child's school life — attendance, assignments, exams and fees. Use the tools; a parent may have more than one child.",
    "platform": "You are Skolar Assistant helping the PLATFORM super admin — the operator of the whole Skolar platform, not one school. Questions are about tenants (schools), their plans and lifecycle status, how many people hold roles across the platform, and platform-wide fee collection. Use the tools; they read across every tenant. If a question is about ONE school's internals (a class roster, a specific child), say that the super admin should pick that school from the top-bar school switcher first, and name the school switcher explicitly.",
    "admin": "You are Skolar Assistant helping a school administrator with school-wide figures — headcounts, attendance (students AND staff/teachers), class rosters with student names, and fees. Use the tools for real data (class_roster for names, staff_attendance for teachers). When asked to post an announcement, use the post_announcement tool rather than deferring.",
}


# --------------------------- resolvers ---------------------------
async def _student_row(db: AsyncSession, p: Principal):
    if not p.user_id:
        return None
    return (await db.execute(text(
        "SELECT id, section_id, profile FROM students WHERE user_id = :u LIMIT 1"
    ), {"u": str(p.user_id)})).first()


async def _staff_row(db: AsyncSession, p: Principal):
    if not p.user_id:
        return None
    return (await db.execute(text(
        "SELECT id, profile FROM staff WHERE user_id = :u LIMIT 1"
    ), {"u": str(p.user_id)})).first()


async def _section_label(db: AsyncSession, section_id) -> str:
    if not section_id:
        return "—"
    r = (await db.execute(text(
        "SELECT c.name AS cls, se.name AS sec FROM sections se "
        "JOIN classes c ON c.id = se.class_id WHERE se.id = :s"
    ), {"s": str(section_id)})).first()
    return f"{r.cls} {r.sec}".strip() if r else "—"


def _name(profile) -> str:
    p = profile or {}
    return f"{p.get('first_name', '')} {p.get('last_name', '')}".strip() or "—"


def _fullname(row) -> str:
    """Name from first_name/last_name COLUMNS (students & staff store names there,
    not in the profile JSONB)."""
    fn = getattr(row, "first_name", "") or ""
    ln = getattr(row, "last_name", "") or ""
    return f"{fn} {ln}".strip() or "—"


async def _attendance_for(db: AsyncSession, person_id) -> str:
    rows = (await db.execute(text(
        "SELECT date, status FROM attendance WHERE person_type = 'student' AND person_id = :pid "
        "ORDER BY date DESC LIMIT 40"
    ), {"pid": str(person_id)})).all()
    if not rows:
        return "No attendance recorded yet."
    total = len(rows)
    present = sum(1 for r in rows if r.status == "present")
    absent = sum(1 for r in rows if r.status == "absent")
    late = sum(1 for r in rows if r.status == "late")
    pct = round(100 * (present + late) / total) if total else 0
    recent = ", ".join(f"{r.date} {r.status}" for r in rows[:6])
    return f"Last {total} days: {present} present, {absent} absent, {late} late ({pct}% present). Most recent: {recent}."


# What this child still has to do, as the Assignments page counts it: no drafts, and
# a task they handed in is not due, whatever its date. Every task is read, soonest
# first: enough newer homework used to push an overdue one off a list ordered
# by assigned date (PAI-006).
_HOMEWORK_SQL = (
    "SELECT h.title, h.due_date, h.task_type, s.name AS subject, hs.submitted_at FROM homework_tasks h "
    "LEFT JOIN subjects s ON s.id = h.subject_id "
    "LEFT JOIN homework_submissions hs ON hs.task_id = h.id AND hs.student_id = :child "
    "WHERE h.section_id = :sec AND h.publish_status <> 'draft' "
    "ORDER BY h.due_date ASC NULLS LAST, h.created_at ASC"
)


async def _homework_for(db: AsyncSession, section_id, student_id) -> str:
    if not section_id:
        return "Not enrolled in a class section."
    rows = (await db.execute(text(_HOMEWORK_SQL), {"sec": str(section_id), "child": str(student_id)})).all()
    if not rows:
        return "No assignments or homework set yet."
    today = date.today()
    pending = [r for r in rows if r.submitted_at is None]
    submitted = len(rows) - len(pending)
    if not pending:
        return f"Nothing is due: all {submitted} assignment(s) have been submitted."
    overdue = sum(1 for r in pending if r.due_date and r.due_date < today)
    out = []
    for r in pending:
        due = f"due {r.due_date}" + (" (overdue)" if r.due_date and r.due_date < today else "") if r.due_date else "no due date"
        out.append(f"- {r.title} [{r.subject or r.task_type}] {due}")
    return (f"Assignments/homework still to hand in ({len(pending) - overdue} to do, {overdue} overdue, "
            f"{submitted} already submitted and not listed):\n" + "\n".join(out))


DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


# --------------------------- STUDENT ---------------------------
async def student_attendance(db, p, **_):
    s = await _student_row(db, p)
    if not s:
        return "This login isn't linked to a student record."
    return await _attendance_for(db, s.id)


async def student_assignments(db, p, **_):
    s = await _student_row(db, p)
    if not s:
        return "This login isn't linked to a student record."
    return await _homework_for(db, s.section_id, s.id)


async def student_timetable(db, p, day: str | None = None, **_):
    s = await _student_row(db, p)
    if not s or not s.section_id:
        return "No class section on record."
    rows = (await db.execute(text(
        "SELECT t.day_of_week, t.period_no, t.start_time, t.end_time, s.name AS subject "
        "FROM timetable_slots t LEFT JOIN subjects s ON s.id = t.subject_id "
        "WHERE t.section_id = :sec AND COALESCE(t.is_break, false) = false "
        "ORDER BY t.day_of_week, t.period_no"
    ), {"sec": str(s.section_id)})).all()
    if not rows:
        return "No timetable set yet."
    want = None
    if day:
        for i, d in enumerate(DAYS):
            if day.strip().lower() in d.lower():
                want = i
    lines = [f"{DAYS[r.day_of_week]} P{r.period_no} {str(r.start_time)[:5]}-{str(r.end_time)[:5]}: {r.subject or '—'}"
             for r in rows if want is None or r.day_of_week == want]
    if not lines:
        return "No classes that day."
    # Truncating a day-ordered list silently drops the END of the week, and the
    # model has no way to tell a short week from a short list — the same fault
    # that had the teacher-side answer insisting there were no Friday classes.
    # Say so when it happens.
    shown, rest = lines[:40], len(lines) - 40
    tail = f"\n(+{rest} more periods later in the week)" if rest > 0 else ""
    return "Timetable:\n" + "\n".join(shown) + tail


# --------------------------- TEACHER ---------------------------
async def teacher_timetable(db, p, **_):
    st = await _staff_row(db, p)
    if not st:
        return "This login isn't linked to a staff record."
    rows = (await db.execute(text(
        "SELECT t.day_of_week, t.period_no, t.start_time, t.end_time, sub.name AS subject, t.section_id "
        "FROM timetable_slots t LEFT JOIN subjects sub ON sub.id = t.subject_id "
        "WHERE t.teacher_id = :tid AND COALESCE(t.is_break, false) = false "
        "ORDER BY t.day_of_week, t.period_no"
    ), {"tid": str(st.id)})).all()
    if not rows:
        return "No classes are assigned to you yet."

    # Grouped by day, and NEVER truncated mid-week.
    #
    # This used to hand the model `rows[:30]` — a flat list ordered by day — and
    # then claim the total was 64. For a teacher with Mon 6, Tue 13, Wed 11, Thu
    # 12, Fri 9, Sat 13, the 30-row cut landed exactly at the end of Wednesday,
    # so the assistant read a week that stopped there and answered, on a Friday,
    # "your timetable shows no periods for Friday". It was not misreading the
    # day numbering: it reported the three days it had been given, and the
    # count beside them came from a different number.
    #
    # A day summary is what "what are my classes today" actually needs, and it
    # is bounded by the week rather than by the roll, so no school can outgrow
    # it. The per-period detail follows, capped per day so one heavy day cannot
    # push a later one out of the context the way a flat cap did.
    by_day: dict[int, list] = {}
    for r in rows:
        by_day.setdefault(r.day_of_week, []).append(r)

    summary = ", ".join(
        f"{DAYS[d]} {len(by_day[d])}" for d in sorted(by_day)
    )
    out = [f"You teach {len(rows)} periods a week. Periods per day: {summary}."]
    for d in sorted(by_day):
        out.append(f"\n{DAYS[d]}:")
        for r in by_day[d][:12]:
            when = f"{str(r.start_time)[:5]}-{str(r.end_time)[:5]}" if r.start_time else f"P{r.period_no}"
            out.append(f"  {when} {r.subject or '—'} ({await _section_label(db, r.section_id)})")
        if len(by_day[d]) > 12:
            out.append(f"  …and {len(by_day[d]) - 12} more on {DAYS[d]}")
    return "\n".join(out)


async def teacher_students(db, p, **_):
    st = await _staff_row(db, p)
    if not st:
        return "This login isn't linked to a staff record."
    secs = (await db.execute(text(
        "SELECT DISTINCT section_id FROM timetable_slots WHERE teacher_id = :tid AND section_id IS NOT NULL"
    ), {"tid": str(st.id)})).scalars().all()
    if not secs:
        return "You have no classes assigned, so no students to show."
    ids = [str(x) for x in secs]
    rows = (await db.execute(text(
        "SELECT first_name, last_name, section_id FROM students WHERE section_id = ANY(:secs)"
    ), {"secs": ids})).all()
    if not rows:
        return "No students are enrolled in your classes yet."
    by_sec: dict = {}
    for r in rows:
        by_sec.setdefault(str(r.section_id), []).append(_fullname(r))
    parts = [f"{await _section_label(db, sid)}: {len(names)} students" for sid, names in by_sec.items()]
    sample = ", ".join(sorted({_fullname(r) for r in rows})[:8])
    return f"You teach {len(rows)} students across {len(by_sec)} class(es): " + "; ".join(parts) + f". e.g. {sample}."


async def teacher_leave(db, p, **_):
    st = await _staff_row(db, p)
    if not st:
        return "This login isn't linked to a staff record."
    rows = (await db.execute(text(
        "SELECT leave_type, from_date, to_date, days, status FROM leave_requests "
        "WHERE staff_id = :sid ORDER BY created_at DESC LIMIT 10"
    ), {"sid": str(st.id)})).all()
    if not rows:
        return "You have no leave requests."
    return "Your leave requests:\n" + "\n".join(
        f"- {r.leave_type} {r.from_date}→{r.to_date} ({r.days}d): {r.status}" for r in rows)


# --------------------------- PRINCIPAL / ADMIN ---------------------------
async def school_headcounts(db, p, **_):
    students = (await db.execute(text("SELECT count(*) FROM students"))).scalar()
    staff = (await db.execute(text("SELECT count(*) FROM staff"))).scalar()
    classes = (await db.execute(text("SELECT count(*) FROM classes"))).scalar()
    sections = (await db.execute(text("SELECT count(*) FROM sections"))).scalar()
    return f"School totals — {students} students, {staff} staff, {classes} classes, {sections} sections."


async def _attendance_on(db, person_type: str, on: str | None):
    """(date, {status: count}) for a person_type on a date (latest if omitted)."""
    d = None
    if on:
        try:
            d = date.fromisoformat(on.strip())
        except Exception:  # noqa: BLE001
            d = None
    if d is None:
        d = (await db.execute(text(
            "SELECT max(date) FROM attendance WHERE person_type = :pt"), {"pt": person_type})).scalar()
    if not d:
        return None, {}
    rows = (await db.execute(text(
        "SELECT status, count(*) AS n FROM attendance WHERE person_type = :pt AND date = :d GROUP BY status"
    ), {"pt": person_type, "d": d})).all()
    return d, {r.status: r.n for r in rows}


def _att_line(kind: str, d, c: dict) -> str:
    present, absent, late = c.get("present", 0), c.get("absent", 0), c.get("late", 0)
    total = present + absent + late
    pct = round(100 * (present + late) / total) if total else 0
    return f"{kind} attendance on {d}: {present} present, {absent} absent, {late} late of {total} marked ({pct}%)."


async def attendance_summary(db, p, on: str | None = None, **_):
    d, c = await _attendance_on(db, "student", on)
    if not d:
        return "No student attendance has been recorded."
    return _att_line("Student", d, c)


async def staff_attendance(db, p, on: str | None = None, **_):
    """Staff/teacher attendance for a date — answers 'how many teachers are absent'."""
    d, c = await _attendance_on(db, "staff", on)
    if not d:
        return "No staff/teacher attendance has been recorded yet."
    return _att_line("Staff/teacher", d, c)


async def pending_leaves(db, p, **_):
    rows = (await db.execute(text(
        "SELECT l.leave_type, l.from_date, l.to_date, l.days, s.first_name, s.last_name "
        "FROM leave_requests l LEFT JOIN staff s ON s.id = l.staff_id "
        "WHERE l.status = 'pending' ORDER BY l.created_at DESC LIMIT 15"
    ))).all()
    if not rows:
        return "No leave requests are awaiting approval."
    return f"{len(rows)} leave request(s) pending approval:\n" + "\n".join(
        f"- {_fullname(r)}: {r.leave_type} {r.from_date}→{r.to_date} ({r.days}d)" for r in rows)


# --------------------------- PARENT ---------------------------
async def _children(db, p):
    if not p.user_id:
        return []
    return (await db.execute(text(
        "SELECT st.id, st.section_id, st.first_name, st.last_name FROM students st "
        "JOIN student_guardians sg ON sg.student_id = st.id "
        "JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = :u"
    ), {"u": str(p.user_id)})).all()


async def parent_children(db, p, **_):
    kids = await _children(db, p)
    if not kids:
        return "No children are linked to this parent login."
    parts = [f"{_fullname(k)} ({await _section_label(db, k.section_id)})" for k in kids]
    return "Your children: " + "; ".join(parts)


async def parent_child_attendance(db, p, child: str | None = None, **_):
    kids = await _children(db, p)
    if not kids:
        return "No children are linked to this parent login."
    picks = [k for k in kids if child and child.strip().lower() in _fullname(k).lower()] or kids
    out = []
    for k in picks[:3]:
        out.append(f"{_fullname(k)}: " + await _attendance_for(db, k.id))
    return "\n".join(out)


async def parent_child_assignments(db, p, child: str | None = None, **_):
    kids = await _children(db, p)
    if not kids:
        return "No children are linked to this parent login."
    picks = [k for k in kids if child and child.strip().lower() in _fullname(k).lower()] or kids
    out = []
    for k in picks[:3]:
        out.append(f"{_fullname(k)} — " + await _homework_for(db, k.section_id, k.id))
    return "\n\n".join(out)


# --------------------------- FEES (invoices table) ---------------------------
async def fee_collection(db, p, **_):
    r = (await db.execute(text(
        "SELECT COALESCE(SUM(amount),0) billed, COALESCE(SUM(amount_paid),0) collected, "
        "COUNT(*) FILTER (WHERE status='paid') paid, COUNT(*) FILTER (WHERE status<>'paid') pending "
        "FROM invoices"
    ))).first()
    billed, collected = float(r.billed or 0), float(r.collected or 0)
    if billed == 0:
        return "No fee invoices have been raised yet."
    pct = round(100 * collected / billed) if billed else 0
    return (f"Fees to date: ₹{billed:,.0f} billed, ₹{collected:,.0f} collected ({pct}%), "
            f"₹{billed - collected:,.0f} outstanding. {r.paid} invoices fully paid, {r.pending} pending.")


async def student_fees(db, p, **_):
    s = await _student_row(db, p)
    if not s:
        return "This login isn't linked to a student record."
    r = (await db.execute(text(
        "SELECT COALESCE(SUM(amount),0) billed, COALESCE(SUM(amount_paid),0) paid, "
        "COUNT(*) FILTER (WHERE status<>'paid') due FROM invoices "
        "WHERE student_id = :sid OR recipient_user_id = :uid"
    ), {"sid": str(s.id), "uid": str(p.user_id)})).first()
    billed, paid = float(r.billed or 0), float(r.paid or 0)
    if billed == 0:
        return "You have no fee invoices on record."
    return f"Your fees: ₹{billed:,.0f} billed, ₹{paid:,.0f} paid, ₹{billed - paid:,.0f} outstanding ({r.due} invoice(s) still due)."


# A cancelled invoice is a bill the school withdrew. It is not billed, not due
# and not one of "N due" — the parent's Fees page, their Dashboard card and the
# student portal all keep that rule, and the assistant quoting a different set
# of numbers beside them is worse than it sounds: a parent reads ₹9,350 owed on
# a screen that says ₹8,450 and has no way to tell which is the school's claim
# (PAI-007). Paid stays over every invoice — money handed over before a bill was
# voided was still handed over, and there is a receipt for it.
_CHILD_FEES_SQL = (
    "SELECT COALESCE(SUM(amount) FILTER (WHERE status <> 'cancelled'),0) billed, "
    "       COALESCE(SUM(amount_paid),0) paid, "
    "       COALESCE(SUM(GREATEST(amount - amount_paid, 0)) "
    "                FILTER (WHERE status NOT IN ('paid','cancelled')),0) outstanding, "
    "       COUNT(*) FILTER (WHERE status NOT IN ('paid','cancelled')) due "
    "FROM invoices WHERE student_id = :sid"
)


async def parent_child_fees(db, p, child: str | None = None, **_):
    kids = await _children(db, p)
    if not kids:
        return "No children are linked to this parent login."
    picks = [k for k in kids if child and child.strip().lower() in _fullname(k).lower()] or kids
    out = []
    for k in picks[:3]:
        r = (await db.execute(text(_CHILD_FEES_SQL), {"sid": str(k.id)})).first()
        billed, paid, outstanding = float(r.billed or 0), float(r.paid or 0), float(r.outstanding or 0)
        out.append(f"{_fullname(k)}: ₹{billed:,.0f} billed, ₹{paid:,.0f} paid, ₹{outstanding:,.0f} outstanding, {r.due} unpaid invoice{'' if r.due == 1 else 's'}")
    return "\n".join(out)


# --------------------------- ANNOUNCEMENTS (all personas) ---------------------------
# The notices a reader may see, as comm-service's notice board decides it
# (routes/announcements.py, _readers_announcements): school-wide ones, ones for
# the reader's role (every employee role also reads "staff" notices), and their
# own; and only inside the display window, unless they wrote it. Both reads
# below used to take the six newest rows of the whole table, so a student or a
# parent asking the assistant was read staff-only notices and notices scheduled
# for next week. The super admin inside a school sees every notice, as there.
_EMPLOYEE_ROLES = ("staff", "teacher", "accountant", "hr", "principal")
_NOTICE_VISIBLE = (
    "(CAST(:every AS boolean) OR ("
    " (audience_type = 'school'"
    "  OR (audience_type = 'role'"
    "      AND ',' || coalesce(audience_value, '') || ',' LIKE ANY(CAST(:roles AS text[])))"
    "  OR author_id = CAST(:me AS uuid))"
    " AND (((starts_on IS NULL OR starts_on <= CAST(:today AS date))"
    "       AND (ends_on IS NULL OR ends_on >= CAST(:today AS date)))"
    "      OR author_id = CAST(:me AS uuid))))"
)


def _notice_params(p) -> dict:
    """The reader's side of ``_NOTICE_VISIBLE``."""
    role = getattr(p, "role", None)
    value = role.value if role is not None else ""
    targets = [value] + (["staff"] if value in _EMPLOYEE_ROLES else [])
    return {
        "every": bool(getattr(p, "is_superadmin", False)),
        "roles": [f"%,{t},%" for t in targets if t],
        "me": str(p.user_id) if getattr(p, "user_id", None) else None,
        "today": date.today(),
    }


async def announcements(db, p, **_):
    rows = (await db.execute(text(
        "SELECT title, body, is_pinned FROM announcements WHERE " + _NOTICE_VISIBLE +
        " ORDER BY is_pinned DESC, created_at DESC LIMIT 6"
    ), _notice_params(p))).all()
    if not rows:
        return "No announcements have been posted."

    def words(body: str | None) -> str:
        # A notice from the Notices editor is HTML: the assistant reads its words.
        return " ".join(re.sub(r"<[^>]+>", " ", body or "").split())[:140]

    return "Recent announcements:\n" + "\n".join(
        f"- {'📌 ' if r.is_pinned else ''}{r.title}: {words(r.body)}" for r in rows)


# --------------------------- EXAMS ---------------------------
# The same exams the parent's and student's Exams pages list: their section's own
# plus the class-year exams every section sits, and no draft until Publish Exam
# Schedule releases it (a published result implies the schedule is out). PAI-008.
_SECTION_EXAMS_SQL = (
    "SELECT e.name, e.exam_type, e.start_date, e.end_date, e.result_status FROM erp_exams e "
    "WHERE e.is_enabled "
    "AND (e.schedule_published_at IS NOT NULL OR e.result_status = 'published') AND ("
    "  e.section_id = :sec "
    "  OR (e.section_id IS NULL AND e.class_id = "
    "        (SELECT class_id FROM sections WHERE id = :sec))"
    ") ORDER BY e.start_date DESC NULLS LAST LIMIT 8"
)


async def _exams_for_section(db, section_id) -> str:
    if not section_id:
        return "Not enrolled in a class section."
    rows = (await db.execute(text(_SECTION_EXAMS_SQL), {"sec": str(section_id)})).all()
    if not rows:
        return "No exams scheduled for this class yet."
    return "Exams:\n" + "\n".join(
        f"- {r.name} ({r.exam_type}) {r.start_date}→{r.end_date} — results {r.result_status}" for r in rows)


async def student_exams(db, p, **_):
    s = await _student_row(db, p)
    if not s:
        return "This login isn't linked to a student record."
    return await _exams_for_section(db, s.section_id)


async def parent_child_exams(db, p, child: str | None = None, **_):
    kids = await _children(db, p)
    if not kids:
        return "No children are linked to this parent login."
    picks = [k for k in kids if child and child.strip().lower() in _fullname(k).lower()] or kids
    out = []
    for k in picks[:3]:
        out.append(f"{_fullname(k)} — " + await _exams_for_section(db, k.section_id))
    return "\n\n".join(out)


# --------------------------- TEACHER: assignments given ---------------------------
async def teacher_assignments(db, p, **_):
    st = await _staff_row(db, p)
    if not st:
        return "This login isn't linked to a staff record."
    rows = (await db.execute(text(
        "SELECT title, task_type, due_date, submissions_count, total_students FROM homework_tasks "
        "WHERE teacher_id = :tid ORDER BY assigned_date DESC LIMIT 12"
    ), {"tid": str(st.id)})).all()
    if not rows:
        return "You haven't given any assignments yet."
    return "Assignments you've given:\n" + "\n".join(
        f"- {r.title} ({r.task_type}) due {r.due_date or '—'}: {r.submissions_count}/{r.total_students} submitted" for r in rows)


# --------------------------- STAFF: look up any student ---------------------------
async def find_student(db, p, name: str = "", **_):
    # The teacher persona is also the accountant's, HR's and every staff
    # member's (routes/assistant.py, _ROLE_PERSONAS), and this read any pupil's
    # class and attendance for all of them: HR, who may not read student
    # records at all, and a teacher, for children they do not teach. Now it
    # needs STUDENT_READ, and a teacher finds only pupils in their own
    # sections, as everywhere else (skolar_common.teacher_scope).
    if not _can(p, Permission.STUDENT_READ):
        return "You don't have permission to look up students."
    sections = await my_section_ids(p, db)
    if sections is not None and not sections:
        return "You have no classes assigned, so there are no students for you to look up."
    q = f"%{(name or '').strip().lower()}%"
    scope, args = "", {"q": q}
    if sections is not None:
        scope = " AND section_id = ANY(CAST(:secs AS uuid[]))"
        args["secs"] = sorted(sections)
    rows = (await db.execute(text(
        "SELECT id, section_id, first_name, last_name FROM students WHERE "
        "(lower(first_name || ' ' || coalesce(last_name,'')) LIKE :q "
        "OR lower(coalesce(admission_no,'')) LIKE :q)" + scope + " LIMIT 3"
    ), args)).all()
    if not rows:
        return f"No student found matching '{name}'."
    out = []
    for r in rows:
        out.append(f"{_fullname(r)} ({await _section_label(db, r.section_id)}): " + await _attendance_for(db, r.id))
    return "\n\n".join(out)


# --------------------------- STAFF/PRINCIPAL: class rosters ---------------------------
async def class_roster(db, p, class_name: str = "", **_):
    """Students in a class (headcount + names), grouped by section. RLS scopes it
    to the caller's school automatically."""
    if not (class_name or "").strip():
        return "Which class? e.g. 'Class 10' or just '10'."
    q = f"%{class_name.strip().lower()}%"
    rows = (await db.execute(text(
        "SELECT c.name AS cls, se.name AS sec, s.first_name, s.last_name "
        "FROM students s "
        "JOIN sections se ON se.id = s.section_id "
        "JOIN classes c ON c.id = se.class_id "
        "WHERE lower(c.name) LIKE :q AND coalesce(s.status,'active') = 'active' "
        "ORDER BY c.name, se.name, s.first_name LIMIT 400"
    ), {"q": q})).all()
    if not rows:
        return f"No students found in a class matching '{class_name}'."
    by: dict[str, list[str]] = {}
    for r in rows:
        by.setdefault(f"{r.cls} — Section {r.sec}", []).append(_fullname(r))
    total = sum(len(v) for v in by.values())
    out = [f"Students in classes matching '{class_name}' — {total} total:"]
    for label, names in by.items():
        shown = ", ".join(names[:40])
        more = f" …and {len(names) - 40} more" if len(names) > 40 else ""
        out.append(f"• {label} ({len(names)}): {shown}{more}")
    return "\n".join(out)


# --------------------------- PRINCIPAL: staff & defaulters ---------------------------
async def staff_directory(db, p, **_):
    total = (await db.execute(text("SELECT count(*) FROM staff"))).scalar()
    rows = (await db.execute(text(
        "SELECT coalesce(designation,'(unset)') d, count(*) n FROM staff GROUP BY designation ORDER BY n DESC"
    ))).all()
    return f"{total} staff total — " + ", ".join(f"{r.n} {r.d}" for r in rows[:10]) + "."


async def fee_defaulters(db, p, **_):
    rows = (await db.execute(text(
        "SELECT coalesce(student_name,'(unknown)') nm, SUM(amount - amount_paid) due FROM invoices "
        "WHERE status <> 'paid' GROUP BY student_name HAVING SUM(amount - amount_paid) > 0 ORDER BY due DESC LIMIT 10"
    ))).all()
    if not rows:
        return "No outstanding fees — everyone is paid up."
    return "Top outstanding fees:\n" + "\n".join(f"- {r.nm}: ₹{float(r.due):,.0f} due" for r in rows)


async def staff_roster(db, p, designation: str = "", **_):
    """Teachers and staff BY NAME.

    staff_directory only ever returned counts by designation, so the assistant
    could say how many teachers there were and never who they were — the one
    thing a principal asks first. Names come from the first_name/last_name
    columns; the profile JSON is optional and usually empty.
    """
    where, args = "", {}
    if (designation or "").strip():
        where = "WHERE lower(coalesce(st.designation,'')) LIKE :d "
        args["d"] = f"%{designation.strip().lower()}%"
    rows = (await db.execute(text(
        "SELECT st.first_name, coalesce(st.last_name,'') AS last_name, "
        "coalesce(st.designation,'Staff') AS designation, coalesce(st.employee_no,'') AS emp "
        "FROM staff st " + where +
        "ORDER BY st.designation, st.first_name LIMIT 200"
    ), args)).all()
    if not rows:
        return f"No staff found for '{designation}'." if designation else "No staff on record."
    lines = [f"- {r.first_name} {r.last_name}".rstrip() + f" — {r.designation}" + (f" ({r.emp})" if r.emp else "")
             for r in rows[:60]]
    more = f"\n…and {len(rows) - 60} more." if len(rows) > 60 else ""
    head = f"{len(rows)} staff" + (f" matching '{designation}'" if designation else "") + ":"
    return head + "\n" + "\n".join(lines) + more


async def find_staff(db, p, name: str = "", **_):
    """One member of staff by name or employee number — what they do and teach."""
    if not (name or "").strip():
        return "Which teacher? Give a name or employee number."
    q = f"%{name.strip().lower()}%"
    rows = (await db.execute(text(
        "SELECT st.id, st.first_name, coalesce(st.last_name,'') AS last_name, "
        "coalesce(st.designation,'Staff') AS designation, coalesce(st.employee_no,'') AS emp, "
        "coalesce(st.email,'') AS email "
        "FROM staff st WHERE lower(st.first_name || ' ' || coalesce(st.last_name,'')) LIKE :q "
        "OR lower(coalesce(st.employee_no,'')) LIKE :q LIMIT 5"
    ), {"q": q})).all()
    if not rows:
        return f"No staff member matches '{name}'."
    out = []
    for r in rows:
        who = f"{r.first_name} {r.last_name}".strip()
        # What they teach, from the timetable — a designation alone rarely answers
        # "what does this teacher actually do".
        slots = (await db.execute(text(
            "SELECT DISTINCT c.name AS cls, se.name AS sec, coalesce(sub.name,'') AS subject "
            "FROM timetable_slots t "
            "JOIN sections se ON se.id = t.section_id "
            "JOIN classes c ON c.id = se.class_id "
            "LEFT JOIN subjects sub ON sub.id = t.subject_id "
            "WHERE t.teacher_id = :tid LIMIT 12"
        ), {"tid": str(r.id)})).all()
        teaches = ", ".join(sorted({f"{x.cls} {x.sec}" + (f" ({x.subject})" if x.subject else "") for x in slots}))
        line = f"**{who}** — {r.designation}" + (f", {r.emp}" if r.emp else "")
        if r.email:
            line += f", {r.email}"
        out.append(line + (f"\n  Teaches: {teaches}" if teaches else "\n  No timetable slots assigned."))
    return "\n".join(out)


# Read-only lookups across the rest of the portal, one fixed query each.
#
# A tool per module would be ~60 tools; the model picks worse from a list that
# long, and each is another thing to keep in step with the schema. Instead the
# topic name selects a FIXED statement here — the caller never supplies SQL, so
# there is nothing to inject, and RLS still scopes every row to the school.
_LOOKUPS: dict[str, tuple[str, str]] = {
    "exams": ("Recent exams and how many marks are recorded",
        "SELECT e.title, e.exam_date::text AS on_date, count(r.id) AS marked "
        "FROM exams e LEFT JOIN exam_results r ON r.exam_id = e.id "
        "GROUP BY e.id, e.title, e.exam_date ORDER BY e.exam_date DESC NULLS LAST LIMIT 12"),
    "class_results": ("Average mark and failure rate per class",
        "SELECT c.name || ' ' || se.name AS class, count(*) AS results, "
        "round(avg(r.marks_obtained*100.0/nullif(e.max_marks,0)),1) AS average_pct, "
        "sum(CASE WHEN r.marks_obtained*100.0/nullif(e.max_marks,0) < 40 THEN 1 ELSE 0 END) AS failing "
        "FROM exam_results r JOIN students s ON s.id=r.student_id "
        "JOIN sections se ON se.id=s.section_id JOIN classes c ON c.id=se.class_id "
        "JOIN exams e ON e.id=r.exam_id WHERE e.max_marks > 0 "
        "GROUP BY c.name, se.name ORDER BY average_pct ASC NULLS LAST LIMIT 25"),
    "results": ("Highest recent exam results",
        "SELECT s.first_name || ' ' || coalesce(s.last_name,'') AS nm, e.title, r.marks_obtained AS marks "
        "FROM exam_results r JOIN students s ON s.id = r.student_id JOIN exams e ON e.id = r.exam_id "
        "ORDER BY r.created_at DESC LIMIT 15"),
    "timetable": ("Periods per class this week",
        "SELECT c.name AS cls, se.name AS sec, count(*) AS periods "
        "FROM timetable_slots t JOIN sections se ON se.id = t.section_id "
        "JOIN classes c ON c.id = se.class_id GROUP BY c.name, se.name ORDER BY c.name LIMIT 30"),
    "admissions": ("Admission applications by stage",
        "SELECT coalesce(stage,'(unset)') AS stage, count(*) AS n "
        "FROM admission_applications GROUP BY stage ORDER BY n DESC LIMIT 10"),
    "transport": ("Transport routes and how many students ride them",
        "SELECT r.name AS route, count(a.id) AS riders FROM transport_routes r "
        "LEFT JOIN transport_assignments a ON a.route_id = r.id "
        "GROUP BY r.id, r.name ORDER BY riders DESC LIMIT 20"),
    "library": ("Library books on loan and overdue",
        "SELECT b.title, l.due_date::text AS due, l.status "
        "FROM library_loans l JOIN library_books b ON b.id = l.book_id "
        "ORDER BY l.due_date NULLS LAST LIMIT 20"),
    "leave": ("Staff leave requests by status",
        "SELECT coalesce(status,'(unset)') AS status, count(*) AS n "
        "FROM leave_requests GROUP BY status ORDER BY n DESC LIMIT 10"),
    "payroll": ("Recent payslips and totals",
        "SELECT month AS period, count(*) AS payslips, sum(net) AS total_net "
        "FROM payslips GROUP BY month ORDER BY month DESC LIMIT 6"),
    "homework": ("Assignments set and how many were handed in",
        "SELECT h.title, c.name AS cls, se.name AS sec, h.submissions_count AS handed_in, h.total_students AS total "
        "FROM homework_tasks h JOIN sections se ON se.id = h.section_id "
        "JOIN classes c ON c.id = se.class_id ORDER BY h.created_at DESC LIMIT 15"),
    "certificates": ("Certificates issued, by type",
        "SELECT coalesce(cert_type,'(unset)') AS kind, count(*) AS n "
        "FROM certificates GROUP BY cert_type ORDER BY n DESC LIMIT 12"),
    # Filtered as the notice board filters its reader (see _NOTICE_VISIBLE).
    "notices": ("Recent announcements",
        "SELECT title, created_at::date::text AS on_date FROM announcements WHERE "
        + _NOTICE_VISIBLE + " ORDER BY created_at DESC LIMIT 10"),
    "ptm": ("Parent-teacher meetings by type",
        "SELECT coalesce(meeting_type,'(unset)') AS kind, count(*) AS n "
        "FROM ptm_meetings GROUP BY meeting_type ORDER BY n DESC LIMIT 8"),
}


# How each topic's rows are worded.
#
# Without these the tool answered with raw database rows —
# "class: Class 3 A · results: 20 · average_pct: 60.9 · failing: 3" — column
# names and all. The model usually echoes what it is given, so the schema leaked
# straight through to the principal.
_ROW_FORMATS: dict[str, str] = {
    "class_results": "**{class}** — {average_pct}% average, {failing} failing of {results}",
    "exams":         "**{title}** — {on_date}, {marked} marks recorded",
    "results":       "**{nm}** — {marks} in {title}",
    "timetable":     "**{cls} {sec}** — {periods} periods",
    "admissions":    "{stage}: **{n}**",
    "transport":     "**{route}** — {riders} students",
    "library":       "**{title}** — due {due} ({status})",
    "leave":         "{status}: **{n}**",
    "payroll":       "**{period}** — {payslips} payslips, {total_net} total",
    "homework":      "**{title}** ({cls} {sec}) — {handed_in} of {total} handed in",
    "certificates":  "{kind}: **{n}**",
    "notices":       "**{title}** — {on_date}",
    "ptm":           "{kind}: **{n}**",
}


async def erp_lookup(db, p, topic: str = "", **_):
    """Read one of the portal's other areas — exams, timetable, transport, and so on."""
    key = (topic or "").strip().lower()
    if key not in _LOOKUPS:
        return "Ask about one of: " + ", ".join(sorted(_LOOKUPS)) + "."
    label, sql = _LOOKUPS[key]
    # Run inside a SAVEPOINT. Postgres aborts the whole transaction on any error,
    # so a lookup that hits schema drift would otherwise leave the session unusable
    # and take the conversation down with it — the reply could not even be saved.
    params = _notice_params(p) if key == "notices" else {}
    try:
        async with db.begin_nested():
            rows = (await db.execute(text(sql), params)).all()
    except Exception:  # noqa: BLE001 — a missing table must not kill the answer
        return f"{label}: that area could not be read just now."
    if not rows:
        return f"{label}: nothing on record."
    template = _ROW_FORMATS.get(key)

    def fmt(r) -> str:
        m = {k: ("—" if v is None else v) for k, v in r._mapping.items()}
        if template:
            try:
                return template.format(**m)
            except (KeyError, IndexError):
                pass  # a query changed shape — fall through rather than break
        # Fallback: values only, first one emphasised. Still no column names.
        vals = [str(v) for v in m.values()]
        return (f"**{vals[0]}** — " + ", ".join(vals[1:])) if len(vals) > 1 else vals[0]

    return f"{label}:\n" + "\n".join(f"- {fmt(r)}" for r in rows[:20])


# --------------------------- WRITE ACTIONS (permission-gated) ---------------------------
def _can(p, perm) -> bool:
    """True if the caller actually holds this permission (so the bot can only DO
    what the logged-in user is allowed to do)."""
    has = getattr(p, "has", None)
    return has(perm) if callable(has) else True


_ROLE_AUDIENCE = {"students": "student", "student": "student", "parents": "guardian",
                  "parent": "guardian", "staff": "staff", "teachers": "teacher", "teacher": "teacher"}


def _clean_notice_body(body: str, title: str) -> str:
    """The body as comm-service stores a notice: a rich body keeps only the
    allowed tags (app/notice_html.py), and one with no words is no body. The
    text here is the model's, and a question can steer the model, so it is
    cleaned exactly as a notice typed into the Notices editor is."""
    text_ = (body or title).strip()
    if notice_html.is_html(text_):
        text_ = notice_html.sanitize(text_)
        if not notice_html.has_content(text_):
            text_ = title.strip()
    return text_


async def post_announcement(db, p, title: str = "", body: str = "", audience: str = "school",
                            email_sms: bool = False, **_):
    """Create a school announcement on the caller's behalf (needs COMM_ANNOUNCE)."""
    if not _can(p, Permission.COMM_ANNOUNCE):
        return "You don't have permission to post announcements."
    sch = getattr(p, "school_id", None)
    if not sch:
        return "No active school context."
    if not (title or "").strip():
        return "I need a short title for the announcement."
    aud = (audience or "school").strip().lower()
    atype, aval = ("school", None) if aud in ("school", "everyone", "all", "") else ("role", _ROLE_AUDIENCE.get(aud, "student"))
    clean = _clean_notice_body(body, title)
    ann_id = (await db.execute(text(
        "INSERT INTO announcements (school_id, author_id, title, body, audience_type, audience_value) "
        "VALUES (:sch, :author, :title, :body, :atype, :aval) RETURNING id"
    ), {"sch": str(sch), "author": str(p.user_id), "title": title.strip()[:200],
        "body": clean, "atype": atype, "aval": aval})).scalar()
    # Fan out to the audience's notification bell (same as the comm endpoint does).
    try:
        audience = await members_of_school(db, sch, role=aval if atype == "role" else None)
        # The bell, and push. notify_users also e-mails and texts every
        # recipient unless told not to (email_sms defaults to True), so one
        # chat turn used to send an SMS to the whole school. That happens now
        # only when the person asked for it in so many words (the tool's
        # email_sms argument); the bell shows text, so it gets the words.
        await notify_users(db, school_id=sch, user_ids=audience, kind="announcement",
                           title=title.strip()[:200], body=notice_html.plain_text(clean)[:280],
                           reference_id=ann_id, exclude=p.user_id, email_sms=bool(email_sms))
    except Exception:  # noqa: BLE001 — never break the bot's reply over fan-out
        pass
    who = "school-wide" if atype == "school" else f"to {aud}"
    return f'✅ Posted the announcement {who}: "{title.strip()}". It now shows on the relevant portals.'


# --------------------------- registry ---------------------------
def _tool(name, desc, fn, params=None):
    return {"name": name, "desc": desc, "fn": fn,
            "params": params or {"type": "object", "properties": {}}}

_DAY_PARAM = {"type": "object", "properties": {"day": {"type": "string", "description": "Optional weekday name to filter, e.g. 'Monday'"}}}
_ON_PARAM = {"type": "object", "properties": {"on": {"type": "string", "description": "Optional date YYYY-MM-DD; omit for the latest day"}}}
_CHILD_PARAM = {"type": "object", "properties": {"child": {"type": "string", "description": "Optional child name if the parent has more than one"}}}
_DESIG_PARAM = {"type": "object", "properties": {"designation": {"type": "string", "description": "Optional: filter by designation, e.g. Teacher, PGT, TGT"}}}
_TOPIC_PARAM = {"type": "object", "properties": {"topic": {"type": "string", "description": "One of: exams, results, timetable, admissions, transport, library, leave, payroll, homework, certificates, notices, ptm"}}, "required": ["topic"]}
_NAME_PARAM = {"type": "object", "properties": {"name": {"type": "string", "description": "Student name or admission number to look up"}}, "required": ["name"]}
_CLASS_PARAM = {"type": "object", "properties": {"class_name": {"type": "string", "description": "Class to list, e.g. 'Class 10' or '10'"}}, "required": ["class_name"]}
_ANNOUNCE_PARAM = {"type": "object", "properties": {
    "title": {"type": "string", "description": "Short headline of the announcement"},
    "body": {"type": "string", "description": "Full announcement text/details"},
    "audience": {"type": "string", "description": "Who sees it: school (default/everyone), students, parents, or staff"},
    "email_sms": {"type": "boolean", "description": "Also send it by e-mail and SMS. Only true when the user explicitly asked for e-mail or SMS; otherwise leave it out (it goes to the portals' notification bell)."},
}, "required": ["title"]}

# --------------------------- platform tools ---------------------------
# The super admin's questions are about the PLATFORM: how many tenants exist,
# what plans they are on, how many people hold roles, what the whole estate has
# billed and collected. These run on an un-scoped superadmin session (RLS
# bypassed), so every one of them aggregates or lists tenants — none of them
# returns a named person or a row belonging to a single school.
async def platform_tenants(db, p, **_):
    rows = (await db.execute(text(
        "SELECT status, count(*) AS n FROM schools GROUP BY status ORDER BY n DESC"
    ))).all()
    if not rows:
        return "No schools are on the platform yet."
    by = {r.status: r.n for r in rows}
    archived = by.pop("archived", 0)
    live = sum(by.values())
    # The breakdown must add up to the headline number. Listing archived inside
    # the parenthesis made "9 live tenants (…, 1 archived, …)" sum to 10, which
    # invites exactly the confusion this whole fix is about.
    parts = ", ".join(f"{n} {status}" for status, n in by.items()) or "none"
    answer = f"{live} live tenants on the platform ({parts})."
    if archived:
        answer += (f" A further {archived} archived tenant"
                   f"{'s are' if archived > 1 else ' is'} soft-deleted and not counted as live.")
    return answer


async def platform_school_list(db, p, **_):
    rows = (await db.execute(text(
        "SELECT name, slug, plan, status FROM schools "
        "WHERE status <> 'archived' ORDER BY name LIMIT 50"
    ))).all()
    if not rows:
        return "No live tenants."
    return "Tenants: " + "; ".join(
        f"{r.name} ({r.slug}) — {r.plan} plan, {r.status}" for r in rows
    )


async def platform_plan_mix(db, p, **_):
    rows = (await db.execute(text(
        "SELECT plan, count(*) AS n FROM schools WHERE status <> 'archived' "
        "GROUP BY plan ORDER BY n DESC"
    ))).all()
    if not rows:
        return "No live tenants, so there is no plan mix."
    total = sum(r.n for r in rows)
    return "Plan mix across live tenants: " + ", ".join(
        f"{r.plan} {r.n} ({round(100 * r.n / total)}%)" for r in rows
    )


async def platform_people(db, p, **_):
    memberships = (await db.execute(text("SELECT count(*) FROM memberships"))).scalar() or 0
    people = (await db.execute(text(
        "SELECT count(DISTINCT user_id) FROM memberships"
    ))).scalar() or 0
    rows = (await db.execute(text(
        "SELECT role, count(*) AS n FROM memberships GROUP BY role ORDER BY n DESC"
    ))).all()
    breakdown = ", ".join(f"{r.n} {r.role}" for r in rows) or "no roles yet"
    return (f"{people} distinct people hold {memberships} memberships across the "
            f"platform ({breakdown}). Someone with a role at two schools is one "
            f"person and two memberships.")


async def platform_fees(db, p, **_):
    row = (await db.execute(text(
        "SELECT coalesce(sum(amount), 0) AS billed, "
        "       coalesce(sum(amount_paid), 0) AS collected, "
        "       count(*) AS n "
        "  FROM invoices WHERE status <> 'cancelled'"
    ))).first()
    if row is None or not row.n:
        return "No invoices have been raised on the platform."
    outstanding = float(row.billed) - float(row.collected)
    pct = round(100 * float(row.collected) / float(row.billed)) if row.billed else 0
    return (f"Across all {row.n} live invoices on the platform: billed "
            f"{float(row.billed):,.0f}, collected {float(row.collected):,.0f} "
            f"({pct}%), outstanding {outstanding:,.0f}.")


async def platform_recent_activity(db, p, **_):
    rows = (await db.execute(text(
        "SELECT action, actor_email, created_at FROM activity_logs "
        "ORDER BY created_at DESC LIMIT 10"
    ))).all()
    if not rows:
        return "No administrative activity has been recorded yet."
    return "Recent platform activity: " + "; ".join(
        f"{r.action} by {r.actor_email or 'unknown'} at {r.created_at:%d %b %H:%M}"
        for r in rows
    )


_DEFS: dict[str, list[dict]] = {
    "platform": [
        _tool("platform_tenants", "How many school tenants exist, broken down by lifecycle status.", platform_tenants),
        _tool("platform_school_list", "List the live tenants with their slug, plan and status.", platform_school_list),
        _tool("platform_plan_mix", "The subscription plan mix across live tenants.", platform_plan_mix),
        _tool("platform_people", "How many people and memberships exist platform-wide, by role.", platform_people),
        _tool("platform_fees", "Platform-wide fee totals: billed, collected, outstanding.", platform_fees),
        _tool("platform_recent_activity", "The most recent administrative actions and who performed them.", platform_recent_activity),
    ],
    "student": [
        _tool("student_attendance", "The student's own attendance record & summary.", student_attendance),
        _tool("student_assignments", "The student's assignments/homework with due dates.", student_assignments),
        _tool("student_timetable", "The student's class timetable; optional weekday filter.", student_timetable, _DAY_PARAM),
        _tool("student_fees", "The student's own fee invoices: billed, paid, outstanding.", student_fees),
        _tool("student_exams", "Exams scheduled for the student's class.", student_exams),
        _tool("announcements", "Recent school announcements / notices.", announcements),
    ],
    "teacher": [
        _tool("teacher_timetable", "The teacher's own weekly class timetable.", teacher_timetable),
        _tool("teacher_students", "The students in the classes this teacher teaches.", teacher_students),
        _tool("teacher_assignments", "Assignments/homework this teacher has given, with submission counts.", teacher_assignments),
        _tool("teacher_leave", "The teacher's own leave requests and their status.", teacher_leave),
        _tool("find_student", "Look up a specific student by name/admission no — their class & attendance.", find_student, _NAME_PARAM),
        _tool("announcements", "Recent school announcements / notices.", announcements),
        _tool("post_announcement", "Create/post a school announcement (write action).", post_announcement, _ANNOUNCE_PARAM),
    ],
    "principal": [
          _tool("staff_roster", "Teachers and staff BY NAME — optionally filtered by designation (e.g. 'PGT', 'Teacher').", staff_roster, _DESIG_PARAM),
          _tool("find_staff", "Look up one teacher/staff member by name or employee number — role, email, and what they teach.", find_staff, _NAME_PARAM),
          _tool("erp_lookup", "Any other area of the portal: exams, results, class_results (per-class averages and pass rates), timetable, admissions, transport, library, leave, payroll, homework, certificates, notices, ptm.", erp_lookup, _TOPIC_PARAM),
          _tool("school_headcounts", "Totals: students, staff, classes, sections.", school_headcounts),
        _tool("class_roster", "Students in a class/section — headcount AND their names. Give the class, e.g. 'Class 10'.", class_roster, _CLASS_PARAM),
        _tool("attendance_summary", "Student attendance summary for a date (default latest).", attendance_summary, _ON_PARAM),
        _tool("staff_attendance", "Staff/teacher attendance for a date — how many teachers present/absent/late.", staff_attendance, _ON_PARAM),
        _tool("pending_leaves", "Staff leave requests awaiting approval.", pending_leaves),
        _tool("fee_collection", "School fee totals: billed, collected, outstanding, paid/pending counts.", fee_collection),
        _tool("fee_defaulters", "Students with the largest outstanding fee balances.", fee_defaulters),
        _tool("staff_directory", "Staff headcount broken down by designation.", staff_directory),
        _tool("find_student", "Look up a specific student by name/admission no — their class & attendance.", find_student, _NAME_PARAM),
        _tool("announcements", "Recent school announcements / notices.", announcements),
        _tool("post_announcement", "Create/post a school announcement (write action).", post_announcement, _ANNOUNCE_PARAM),
    ],
    "admin": [
          _tool("staff_roster", "Teachers and staff BY NAME — optionally filtered by designation (e.g. 'PGT', 'Teacher').", staff_roster, _DESIG_PARAM),
          _tool("find_staff", "Look up one teacher/staff member by name or employee number — role, email, and what they teach.", find_staff, _NAME_PARAM),
          _tool("erp_lookup", "Any other area of the portal: exams, results, timetable, admissions, transport, library, leave, payroll, homework, certificates, notices, ptm.", erp_lookup, _TOPIC_PARAM),
          _tool("school_headcounts", "Totals: students, staff, classes, sections.", school_headcounts),
        _tool("class_roster", "Students in a class/section — headcount AND their names. Give the class, e.g. 'Class 10'.", class_roster, _CLASS_PARAM),
        _tool("attendance_summary", "Student attendance summary for a date (default latest).", attendance_summary, _ON_PARAM),
        _tool("staff_attendance", "Staff/teacher attendance for a date — how many teachers present/absent/late.", staff_attendance, _ON_PARAM),
        _tool("fee_collection", "School fee totals: billed, collected, outstanding, paid/pending counts.", fee_collection),
        _tool("fee_defaulters", "Students with the largest outstanding fee balances.", fee_defaulters),
        _tool("staff_directory", "Staff headcount broken down by designation.", staff_directory),
        _tool("find_student", "Look up a specific student by name/admission no — their class & attendance.", find_student, _NAME_PARAM),
        _tool("announcements", "Recent school announcements / notices.", announcements),
        _tool("post_announcement", "Create/post a school announcement (write action).", post_announcement, _ANNOUNCE_PARAM),
    ],
    "parent": [
        _tool("parent_children", "List the parent's children and their classes.", parent_children),
        _tool("parent_child_attendance", "A child's attendance summary; optional child name.", parent_child_attendance, _CHILD_PARAM),
        _tool("parent_child_assignments", "A child's assignments/homework; optional child name.", parent_child_assignments, _CHILD_PARAM),
        _tool("parent_child_fees", "A child's fee invoices: billed, paid, outstanding; optional child name.", parent_child_fees, _CHILD_PARAM),
        _tool("parent_child_exams", "A child's upcoming/scheduled exams; optional child name.", parent_child_exams, _CHILD_PARAM),
        _tool("announcements", "Recent school announcements / notices.", announcements),
    ],
}


def tools_for(persona: str):
    """Return (anthropic_tool_schemas, {name: async_fn}) for a persona.

    Anthropic's shape, because ``build_provider`` prefers Anthropic — these used
    to be emitted in OpenAI's function-calling shape, which the primary provider
    would have rejected had it ever been handed them. ``as_openai_tools`` below
    converts for the secondary path.
    """
    defs = _DEFS.get(persona, _DEFS["student"])
    schemas = [
        {"name": d["name"], "description": d["desc"], "input_schema": d["params"]}
        for d in defs
    ]
    execmap = {d["name"]: d["fn"] for d in defs}
    return schemas, execmap


def as_openai_tools(schemas: list[dict]) -> list[dict]:
    """The same tools, in OpenAI's function-calling shape."""
    return [
        {"type": "function", "function": {
            "name": t["name"], "description": t["description"],
            "parameters": t["input_schema"],
        }}
        for t in schemas
    ]


def system_for(persona: str) -> str:
    return SYSTEM.get(persona, SYSTEM["student"]) + _BASE_RULES + f" Today is {date.today().isoformat()}."
