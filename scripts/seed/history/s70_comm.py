"""Communication and the front office, April 2024 to today.

What the Communication, Configuration and Front Office screens of a school that
has run on Skolar for two and a half years hold, and the bell that went with it:

* **Setup**: Notification Templates (``notification_templates``), the
  auto-notification matrix (``notification-config``), SMS / e-mail / system SMS
  templates (``cfg-*``, DLT ids of 19 digits), notice-print templates, and the
  attendance alert rules (``attendance-notifications``; the Active "Absent"
  rule is the one attendance.py really sends).
* **Notice board**: announcements for all three sessions, each with the window
  a principal gives it (old ones ended; pinned only while they run), school-wide
  and role-targeted. demo_school.py's five titles stay as keys.
* **Bell**: what the product rings for each of those - announcement, holiday,
  event, newsletter, message, notice (communication log) and attendance
  (absence alert) - for every login it reaches, read once they are old.
* **Messages**: threads between the logins that would talk (parent and their
  child's Maths teacher, students and their teachers, principal and teachers),
  with ``last_message_at`` the newest message and unread exactly the messages
  the other side has not opened.
* **Newsletters** (``comm-newsletter``), four a session; the next one saved,
  not enabled.
* **Communication log** (``outbound_messages``): fee reminders to families with
  dues on the date, holiday and reopening notices, PTM invitations, datesheets,
  results and event invitations, plus one absence-alert row for every absence of
  a child whose parent has a login, after the rule was switched on. SMS and
  e-mail rows say ``not_configured`` with the product's own wording: this server
  has no gateway (NOTIFY_CHANNELS), and a log claiming delivery would be false.
* **Front office**: visitors on school days, service requests, scheduled
  services, invitees for the big functions, clubs and activities with their
  in-charge, biometric devices, and device punches for the last two weeks read
  from staff attendance (none where there is none). No gallery: only real
  photographs belong there.

Seed-owned rows carry whole-minute timestamps (the app stamps microseconds);
re-runs replace only those, and only of the kinds and modules this step writes.
"""
from __future__ import annotations

import re
from collections import defaultdict
from datetime import date, datetime, time, timedelta

import people_data as P
import school_calendar as cal
from ctx import IST, Ctx, Jsonb

try:
    from s30_exams import PLAN as EXAM_PLAN
except Exception:  # pragma: no cover
    EXAM_PLAN = []
try:
    from s10_plan import JOINERS
except Exception:  # pragma: no cover
    JOINERS = {}

SCHOOL = "Green Valley School"
RULES_ON = date(2024, 6, 3)            # attendance alert rule switched on when school reopened after go-live
NOTIF_KINDS = ["announcement", "holiday", "event", "newsletter", "message", "notice", "attendance"]
MY_MODULES = ["cfg-sms-template", "cfg-email-template", "cfg-system-sms-template", "comm-notice-print",
              "comm-newsletter", "attendance-notifications", "visitors", "service-requests",
              "scheduled-services", "invitees", "activities", "biometric", "attendance-device-logs"]
RANGOTSAVA = "Annual Day - 'Rangotsava'"
DEMO_TITLES = ["Half-Yearly Examination schedule", "Term 2 fee", "Unit Test 1 results", "Annual Sports Day",
               "Staff meeting — Friday 2 PM"]
EMPLOYEE_ROLES = ("staff", "teacher", "accountant", "hr", "principal")
NO_SMS = ("No SMS gateway is set up on this server (NOTIFY_CHANNELS with SMS_API_URL), so nothing went out "
          "by SMS ({n} mobile number{s} on file). It was delivered in the app only.")
NO_EMAIL = ("No e-mail provider is set up on this server (NOTIFY_CHANNELS with SMTP or Microsoft Graph), so "
            "nothing went out by e-mail ({n} e-mail address{es} on file). It was delivered in the app only.")
IN_APP = "Delivered to the in-app notification feed."


def run(ctx: Ctx) -> None:
    w = World(ctx)
    w.setup()
    w.announcements()
    w.calendar_bells()
    w.newsletters()
    w.messages()
    w.outbound()
    w.absence_alerts()
    w.front_office()
    w.flush()


def _d(dt: datetime) -> str:
    return f"{dt.day:02d} {dt.strftime('%b')}, {dt.year} {dt.hour:02d}:{dt.minute:02d}"


def _long(d: date) -> str:
    return f"{d.strftime('%A')}, {d.day} {d.strftime('%B %Y')}"


def _short(d: date) -> str:
    return f"{d.day} {d.strftime('%b %Y')}"


class World:
    def __init__(self, ctx: Ctx):
        self.ctx = ctx
        self.cur = ctx.cur
        self.now = ctx.at(ctx.today, 7, 30)          # nothing seeded happens after this
        self.notes: list[tuple] = []
        self.bulk_rows: dict[str, list] = defaultdict(list)
        self._outbound_rows: list[tuple] = []
        self.keep: dict[str, set] = defaultdict(set)
        self.members: dict[str, list] = defaultdict(list)
        self.role_of: dict = {}
        for uid, role, email in ctx.all("""SELECT u.id, m.role, lower(u.email) FROM memberships m JOIN users u ON u.id=m.user_id
                                            WHERE m.school_id=%s ORDER BY u.email""", (ctx.school,)):
            self.members[role].append(uid)
            self.role_of[uid] = role
        self.by_email = {e: u for u, _r, e in ctx.all("""SELECT u.id, m.role, lower(u.email) FROM memberships m
                                                         JOIN users u ON u.id=m.user_id WHERE m.school_id=%s""", (ctx.school,))}
        self.everyone = [u for r in self.members.values() for u in r]
        self.staff = {r["employee_no"]: r for r in ctx.dicts(
            """SELECT employee_no, first_name || ' ' || last_name AS name, designation, user_id, phone
                 FROM staff WHERE school_id=%s AND status='active' ORDER BY employee_no""", (ctx.school,))}
        self.exams = self._exam_windows()
        self.ptms = self._ptm_days()

    # ── shared ────────────────────────────────────────────────────────────────
    def in_post(self, emp: str, d: date) -> bool:
        return emp in self.staff and JOINERS.get(emp, date(2000, 1, 1)) <= d

    def who(self, emp: str) -> str:
        return self.staff[emp]["name"] if emp in self.staff else ""

    def audience(self, kind: str, value: str | None = None) -> list:
        if kind == "school":
            return list(self.everyone)
        out: list = []
        for one in (value or "").split(","):
            for r in (EMPLOYEE_ROLES if one == "staff" else (one,)):
                out += self.members.get(r, [])
        return list(dict.fromkeys(out))

    def read_at(self, user, created: datetime, rng, *, fast: bool = False):
        """Read once it is old; the last few days' mostly not yet."""
        age = (self.now - created).days
        role = self.role_of.get(user, "teacher")
        p_old = {"principal": .99, "teacher": .97, "parent": .96, "student": .92}.get(role, .95)
        p = p_old if age > 10 else (.7 if age > 3 else .3)
        if rng.random() >= p:
            return None
        lag = timedelta(minutes=rng.randint(4, 90) if fast else rng.choice([rng.randint(10, 240), rng.randint(300, 1500)]))
        at = created + lag
        return at if at <= self.now else None

    def bell(self, users, kind: str, title: str, body: str | None, ref, created: datetime, rng,
             exclude=None, read=None) -> None:
        if created > self.now:
            return
        for u in dict.fromkeys(users):
            if exclude is not None and str(u) == str(exclude):
                continue
            r = read(u) if read else self.read_at(u, created, rng)
            self.notes.append((self.ctx.school, u, kind, title[:200], body, ref, r, created, created))

    def rec(self, module: str, match: dict, data: dict, created: datetime, created_by=None):
        rid = self.ctx.record(module, match, data, created=created, created_by=created_by)
        self.keep[module].add(rid)
        self.ctx.count(module)
        return rid

    def many(self, module: str, data: dict, created: datetime) -> None:
        """A high-volume record, written in one go at the end (nothing points at these)."""
        self.bulk_rows[module].append((self.ctx.school, module, Jsonb(data), self.ctx.principal, created, created))
        self.ctx.count(module)

    def _exam_windows(self) -> dict:
        """{(session, exam name): (first paper, last paper, results published)} from the exams, else the plan."""
        out = {}
        for r in self.ctx.dicts("""SELECT y.name AS session, e.name, min(e.start_date) AS s, max(e.end_date) AS e,
                                          max(e.published_at) AS pub, max(e.schedule_published_at) AS sched
                                     FROM erp_exams e JOIN academic_years y ON y.id=e.academic_year_id
                                    WHERE e.school_id=%s GROUP BY 1,2""", (self.ctx.school,)):
            pub = r["pub"].astimezone(IST).date() if r["pub"] else None
            if pub and (pub > self.ctx.today or r["pub"] > self.now):
                pub = None
            out[(r["session"], r["name"])] = (r["s"], r["e"], pub)
        for name, _t, _term, _mx, _pm, starts in EXAM_PLAN:
            for session, first in starts.items():
                # The exams step's own rows win; rows that disagree with its plan by weeks
                # are an older demo's, and the plan is what the exams step will write.
                have = out.get((session, name))
                if not have or abs((have[0] - first).days) > 21:
                    days = 10 if "Examination" in name else 5
                    last = first
                    for _ in range(days - 1):
                        last = cal.next_school_day(last + timedelta(days=1))
                    pub = cal.next_school_day(last + timedelta(days=16))
                    if name == "Annual Examination":       # declared before the session closes
                        pub = min(pub, cal.prev_school_day(date(int(session[:4]) + 1, 3, 25)))
                    out[(session, name)] = (first, last, pub if pub <= self.ctx.today else None)
        return out

    def _ptm_days(self) -> dict:
        """{session: [PTM days]}: the days with many meetings in ptm_meetings, else the school's usual ones."""
        out: dict = defaultdict(list)
        for d, n in self.ctx.all("""SELECT (scheduled_at AT TIME ZONE 'Asia/Kolkata')::date, count(*) FROM ptm_meetings
                                     WHERE school_id=%s GROUP BY 1 HAVING count(*) >= 8 ORDER BY 1""", (self.ctx.school,)):
            yr = self.ctx.year_of(d)
            if yr:
                out[yr.name].append(d)
        if not out:
            for yr in self.ctx.years:
                for name in ("Unit Test 1", "Half-Yearly Examination", "Annual Examination"):
                    w = self.exams.get((yr.name, name))
                    if not w or not w[2]:
                        continue
                    d = w[2] + timedelta(days=(5 - w[2].weekday()) % 7 or 7)      # the Saturday after results
                    if d <= yr.end:
                        out[yr.name].append(d)
        return out

    # ── setup ────────────────────────────────────────────────────────────────
    def setup(self) -> None:
        ctx = self.ctx
        made = ctx.at(date(2024, 3, 21), 16)
        ctx.setting("notification_templates", {"events": [
            _tpl("New Admission", "Welcome to {school_name}",
                 "Welcome to {school_name}. {student_name} is admitted to {class_name} with admission number {admission_no}."),
            _tpl("Fee Due Reminder", "Fee reminder – {school_name}",
                 "{amount_due} is outstanding for {student_name} on '{invoice_title}', due {due_date}. Please pay through the parent app or at the fee counter.\n– {school_name}"),
            _tpl("Fee Received", "Fee received – {school_name}",
                 "Received {amount_paid} for {student_name} on '{invoice_title}'. Receipt {receipt_no}. Balance {balance}.\n– {school_name}"),
            _tpl("PTM Reminder", "Parent-teacher meeting scheduled",
                 "A parent-teacher meeting has been scheduled for {date}. We look forward to seeing you."),
            _tpl("Holiday Notice", "Holiday: {holiday_name}",
                 "{holiday_name}: {date}. Please see the school calendar in the app for details."),
            _tpl("Homework Assigned", "New homework: {task_title}",
                 "New homework: {task_title}, due {due_date}. Details are in the app."),
        ], "updatedAt": made.isoformat()})
        rows = [("New Admission Notification", 1, 0, 1, 0), ("On Fee Payment Notification", 1, 0, 1, 0),
                ("Student Attendance In Notification", 0, 0, 1, 0), ("Student Attendance Out Notification", 0, 0, 1, 0),
                ("Employee Attendance In Notification", 0, 0, 1, 0), ("Employee Attendance Out Notification", 0, 0, 1, 0),
                ("Student Birthday Notification", 0, 0, 1, 0), ("Employee Birthday Notification", 0, 0, 1, 0),
                ("Employee Leave Apply Notification", 0, 0, 1, 0), ("Employee Leave Approve Notification", 0, 0, 1, 0),
                ("Student Absent Notification", 1, 0, 1, 0), ("Parent Login Notification", 0, 0, 1, 0),
                ("Student Promote Notification", 0, 0, 1, 0), ("Homework Create Notification", 0, 0, 1, 0),
                ("Daily Diary Create Notification", 0, 0, 1, 0), ("Study Document Create Notification", 0, 0, 1, 0),
                ("Online Registration Notification", 0, 1, 1, 0)]
        ctx.setting("notification-config", {
            "absentTime": "10:30 AM", "attendanceSmsSkip": False, "attendanceOutMinutes": "60",
            "notifications": [{"name": n, "sms": bool(a), "email": bool(b), "app": bool(c), "whatsapp": bool(d)}
                              for n, a, b, c, d in rows]})

        sms = [
            ("Fee Reminder", "1107171214563390211",
             "Dear Parent, {amount} towards fees of {student_name} ({class_name}) is due on {due_date}. Please pay via the parent app or at the school counter. - {school_name}"),
            ("Holiday Notice", "1107171214563391322",
             "Dear Parent, the school will remain closed {date}. Classes resume as per the calendar in the app. - {school_name}"),
            ("PTM Invitation", "1107171214563392433",
             "Dear Parent, you are invited to the Parent-Teacher Meeting on {date} from {time}. Please meet the class teacher of {student_name}. - {school_name}"),
            ("Exam Schedule", "1107171214563393544",
             "Dear Parent, {exam_name} begins on {date}. The datesheet is in the parent app. - {school_name}"),
            ("Result Published", "1107171214563394655",
             "Dear Parent, results of {exam_name} are published. Please see the report in the parent app. - {school_name}"),
            ("Event Invitation", "1107171214563395766",
             "Dear Parent, you are invited to our {exam_name} on {date} at {time}. - {school_name}"),
            ("School Reopening", "1107171214563396877",
             "Dear Parent, school reopens on {date}. Buses run on the usual timings. - {school_name}"),
            ("Transport Delay", "1107171214563397988",
             "Dear Parent, the school bus is running late today by about {time}. We regret the inconvenience. - {school_name}"),
        ]
        for i, (name, dlt, body) in enumerate(sms):
            c = ctx.at(date(2024, 3, 21), 11, 10 + 3 * i)
            self.rec("cfg-sms-template", {"name": name}, {"dlt": dlt, "smsBody": body, "sampleBody": _sample(body),
                                                          "createDate": _d(c), "enabled": name != "Transport Delay"}, c)
        emails = [
            ("Exam Datesheet", "{exam_name} datesheet – {school_name}",
             "Dear Parent,\n\nPlease find the datesheet for {exam_name} in the Exams section of the parent app. "
             "Papers begin at 8:15 AM; students should reach school by 7:50 AM.\n\nRegards,\nOffice of the Principal\n{school_name}"),
            ("Fee Reminder", "Fee reminder – {school_name}",
             "Dear Parent,\n\nThis is a reminder that {amount} towards the fees of {student_name} ({class_name}) is due on "
             "{due_date}. You can pay through the parent app (UPI, cards, net banking) or at the fee counter between "
             "8:00 AM and 1:00 PM.\n\nIgnore this message if you have already paid.\n\nAccounts Office\n{school_name}"),
            ("PTM Invitation", "Parent-Teacher Meeting on {date}",
             "Dear Parent,\n\nYou are invited to the Parent-Teacher Meeting on {date}, 8:30 AM to 12:30 PM. Report cards "
             "will be shared by the class teachers.\n\nRegards,\n{school_name}"),
            ("Event Invitation", "You are invited – {school_name}",
             "Dear Parent,\n\nWe are delighted to invite you to {exam_name} on {date}. Please carry the invitation card "
             "sent with your child.\n\nWarm regards,\n{school_name}"),
            ("Welcome to the new session", "Welcome to the new academic session – {school_name}",
             "Dear Parent,\n\nWelcome to the new academic session. The calendar, timetable and fee schedule are in the "
             "parent app.\n\nRegards,\nPrincipal\n{school_name}"),
        ]
        for i, (name, subject, body) in enumerate(emails):
            c = ctx.at(date(2024, 3, 21), 12, 5 + 4 * i)
            self.rec("cfg-email-template", {"name": name}, {"subject": subject, "fromEmail": "office@greenvalley.edu",
                                                            "ccEmail": "", "bccEmail": "principal@greenvalley.edu" if "Fee" not in name else "accounts@greenvalley.edu",
                                                            "body": body, "createDate": _d(c), "enabled": True}, c)
        system = [
            ("Fee Payment", "1107171214563398099",
             "Dear Parent, received {amount_paid} for {student_name} against {invoice_title}. Receipt {receipt_no}. Balance {balance}. - {school_name}"),
            ("Student Absent", "1107171214563399101",
             "Dear Parent, {student_name} is absent from school today, {date}. Please inform the class teacher if this is unexpected. - {school_name}"),
            ("Result Publish", "1107171214563300212",
             "Dear Parent, results of {exam_name} are published in the parent app. - {school_name}"),
            ("Leave Apply", "1107171214563301323",
             "Leave request for {student_name} ({leave_type}) from {from_date} to {to_date} is received. - {school_name}"),
            ("Admission Enquiry", "1107171214563302434",
             "Dear {parent_name}, thank you for your enquiry for {student_name} in {class_name}. Our admissions office will call you shortly. - {school_name}"),
        ]
        for i, (name, dlt, body) in enumerate(system):
            c = ctx.at(date(2024, 3, 22), 10, 5 + 4 * i)
            self.rec("cfg-system-sms-template", {"name": name}, {"dlt": dlt, "smsBody": body, "sample": body,
                                                                 "createDate": _d(c), "enabled": True}, c)
        notices = [
            ("Holiday notice", "Students, Parents",
             "<p>Dear Parents,</p><p>The school will remain closed on account of ________ on ________. Classes resume on ________.</p><p>Principal</p>"),
            ("PTM circular", "Parents",
             "<p>Dear Parents,</p><p>A Parent-Teacher Meeting will be held on ________ from 8:30 AM to 12:30 PM. Report cards will be shared by the class teachers. Please bring the PTM slip.</p><p>Principal</p>"),
            ("Examination datesheet", "Students, Parents",
             "<p>Dear Parents,</p><p>The ________ examination will begin on ________. The datesheet is attached. Students must carry their ID card and admit card every day.</p><p>Principal</p>"),
            ("Staff meeting", "Employees",
             "<p>All teaching staff are requested to attend a meeting in the conference room on ________ at 2:00 PM.</p><p>Agenda: ________</p><p>Principal</p>"),
        ]
        for i, (name, to, body) in enumerate(notices):
            c = ctx.at(date(2024, 4, 4), 13, 10 + 6 * i)
            self.rec("comm-notice-print", {"name": name}, {"title": name, "body": body, "displayTo": to,
                                                           "date": _d(c), "enabled": True}, c)
        rules = [("Parents", "Absent", "SMS", "Dear Parent, {name} was marked absent today ({date}). Please inform the class teacher if this is unexpected.", "Active"),
                 ("Parents", "Below Threshold", "Email", "Dear Parent, {name}'s attendance this month is below 75 per cent. Please meet the class teacher.", "Active"),
                 ("Parents", "Late", "App Push", "{name} reached school late today ({date}).", "Paused")]
        for i, (aud, ev, ch, msg, st) in enumerate(rules):
            self.rec("attendance-notifications", {"event": ev, "audience": aud},
                     {"channel": ch, "message": msg, "status": st}, ctx.at(RULES_ON - timedelta(days=3), 12, 20 + i))
        ctx.count("settings documents", 2)

    # ── notice board ─────────────────────────────────────────────────────────
    def announcements(self) -> None:
        ctx, rng = self.ctx, Ctx.rng("comm:announcements")
        rows = []
        for yr in ctx.years:
            rows += self._session_notices(yr)
        cur = self.cur
        # demo_school.py's five, as an older run wrote them (stamped by the database clock).
        cur.execute("""DELETE FROM announcements WHERE school_id=%s AND title = ANY(%s)
                         AND date_trunc('minute', created_at) <> created_at""", (ctx.school, DEMO_TITLES))
        keep = []
        for a in rows:
            created = a["created"]
            if created > self.now:
                continue
            pinned = a.get("pin", False) and (a["ends"] is None or a["ends"] >= ctx.today) and a["starts"] <= ctx.today
            aid = ctx.upsert_by("announcements", {"school_id": ctx.school, "title": a["title"], "starts_on": a["starts"]}, {
                "author_id": ctx.principal, "body": a["body"], "audience_type": a["aud"],
                "audience_value": a.get("val"), "is_pinned": pinned, "ends_on": a["ends"],
                "created_at": created, "updated_at": created})
            keep.append(aid)
            ctx.count("announcements")
            if a["starts"] <= created.date() and (a["ends"] is None or a["ends"] >= created.date()):
                users = self.audience(a["aud"], a.get("val"))
                self.bell(users, "announcement", a["title"], _plain(a["body"])[:280], aid, created, rng,
                          exclude=ctx.principal)
        cur.execute("""DELETE FROM announcements WHERE school_id=%s AND author_id=%s AND id <> ALL(%s)
                         AND date_trunc('minute', created_at) = created_at""", (ctx.school, ctx.principal, keep))

    def _session_notices(self, yr) -> list[dict]:
        S, y = yr.name, yr.y
        hol = {name: (s, e or s) for name, s, e, _k in cal.HOLIDAYS.get(S, [])}
        fn = {t: d for t, d, _x in cal.FUNCTIONS.get(S, [])}
        at = self.ctx.at
        out: list[dict] = []

        def add(title, body, created: datetime, starts: date, ends: date | None, aud="school", val=None, pin=False):
            # Posted from the office on a working day, not at the weekend.
            shift = timedelta(days=max(0, created.weekday() - 4))
            created, starts = created - shift, (starts - shift if starts == created.date() else starts)
            out.append({"title": title, "body": body, "created": created, "starts": starts, "ends": ends,
                        "aud": aud, "val": val, "pin": pin})

        vac_s, vac_e = hol["Summer Vacation"]
        reopen = cal.next_school_day(vac_e + timedelta(days=1))
        first = cal.next_school_day(yr.start)
        add(f"Welcome to the {S} session",
            f"Classes for {S} begin on {_long(first)}. School hours are 8:00 AM to 1:45 PM, Monday to Friday. "
            f"Timetables, the fee schedule and the calendar are in the app. Summer vacation runs from "
            f"{_short(vac_s)} to {_short(vac_e)}.", at(yr.start - timedelta(days=4), 9, 15), yr.start - timedelta(days=4),
            first + timedelta(days=9))
        add("Summer vacation",
            f"School closes for the summer after classes on {_long(vac_s - timedelta(days=1))} and reopens on "
            f"{_long(reopen)}. Holiday homework is in the app for each class.",
            at(vac_s - timedelta(days=6), 12, 30), vac_s - timedelta(days=6), vac_s)
        add(f"School reopens on {reopen.strftime('%A')}, {reopen.day} {reopen.strftime('%B')}",
            f"School reopens on {_long(reopen)}. Buses run on the usual route timings from that morning. "
            "Students should come in full uniform with their ID cards.",
            at(reopen - timedelta(days=6), 11), reopen - timedelta(days=6), reopen + timedelta(days=1))
        add("Transport routes and timings",
            f"Bus routes, stops and pickup times for {S} are in the app under Transport. Please be at the stop "
            "five minutes early; buses do not wait beyond two minutes.",
            at(reopen - timedelta(days=4), 15), reopen - timedelta(days=4), reopen + timedelta(days=14),
            aud="role", val="parent,student")
        add("CBSE capacity-building workshop",
            "All teachers will attend the in-house workshop on competency-based assessment from 9:00 AM to 1:00 PM, "
            f"two days before school reopens. Attendance will be marked.",
            at(vac_e - timedelta(days=20), 10), vac_e - timedelta(days=20), vac_e, aud="role", val="staff")
        add("Staff meeting — Friday 2 PM",
            "All teaching staff to assemble in the conference room. Agenda: the session plan, class allotment and "
            "the examination calendar.", at(reopen + timedelta(days=1), 9), reopen + timedelta(days=1),
            _friday(reopen + timedelta(days=2)), aud="role", val="staff")
        for term, (issued, due) in ((1, (date(y, 6, 15), date(y, 7, 15))), (2, (date(y, 10, 1), date(y, 11, 15)))):
            add(f"Term {term} fee",
                f"Term {term} tuition for {S} is payable by {due.day} {due.strftime('%B')}. Invoices are in the Fees "
                "section of the parent app; a late fee applies after the grace period.",
                at(issued, 10), issued, due)
        for exam, lead, title in (("Unit Test 1", 12, "Unit Test 1 schedule"),
                                  ("Half-Yearly Examination", 21, "Half-Yearly Examination schedule"),
                                  ("Unit Test 2", 12, "Unit Test 2 schedule"),
                                  ("Annual Examination", 21, "Annual Examination schedule")):
            win = self.exams.get((S, exam))
            if not win:
                continue
            s, e, pub = win
            what = "Classes 1 to 9 and 11" if exam == "Annual Examination" else "Classes 1 to 12"
            add(title,
                f"The {exam} for {what} runs from {_short(s)} to {_short(e)}. Datesheets are in the Exams section. "
                "Papers begin at 8:15 AM; school closes at 11:30 AM on examination days.",
                at(s - timedelta(days=lead), 10, 30), s - timedelta(days=lead), e, pin=True)
            if pub:
                add(f"{exam} results" if exam != "Unit Test 1" else "Unit Test 1 results",
                    f"{exam} results are published for {what}. Report cards are in the app"
                    + ("; class teachers will go through them at the Parent-Teacher Meeting." if "Unit" not in exam else "."),
                    at(pub, 15, 30), pub, pub + timedelta(days=12))
        pre = self.exams.get((S, "Pre-Board Examination"))
        if pre:
            add("Pre-Board Examination, Classes 10 and 12",
                f"The Pre-Board for Classes 10 and 12 runs from {_short(pre[0])} to {_short(pre[1])}, on the CBSE pattern. "
                "Admit cards will be given in class.", at(pre[0] - timedelta(days=20), 11), pre[0] - timedelta(days=20), pre[1])
        for d in self.ptms.get(S, []):
            add(f"Parent-Teacher Meeting on {d.day} {d.strftime('%B')}",
                f"The Parent-Teacher Meeting is on {_long(d)}, 8:30 AM to 12:30 PM, in the classrooms. Please meet "
                "the class teacher and the subject teachers. Transport will not run that day.",
                at(d - timedelta(days=8), 14), d - timedelta(days=8), d, aud="role", val="parent")
        for t, lead, ends_plus, aud, val, body in (
            ("Investiture Ceremony", 7, 0, "school", None, "The new student council and house captains take office in the morning assembly. Parents of council members are invited."),
            ("Independence Day Assembly", 6, 1, "school", None, "Flag hoisting on 15 August at 8:00 AM, followed by the cultural programme. Attendance is voluntary; students come in uniform."),
            ("Teachers' Day", 5, 0, "role", "student", "Class 12 students will host Teachers' Day. Regular classes end at 11:00 AM."),
            ("Children's Day", 6, 0, "school", None, "Fun fair and talent show for Nursery to Class 8. Students may come in colour dress."),
            ("Annual Sports Day", 22, 0, "school", None, "Annual Sports Day is on the second Saturday of December, on the main ground from 8:30 AM. House captains will share the event list; parents are welcome."),
            ("Annual Day - 'Rangotsava'", 21, 0, "school", None, "Our Annual Day, Rangotsava, is in the school auditorium from 5:00 PM. Invitation cards go home with students; two passes per family."),
            ("Science Exhibition", 14, 0, "school", None, "Projects from Classes 6 to 12 in the labs and the auditorium from 9:00 AM to 1:00 PM. Parents are welcome."),
            ("Farewell for Class 12", 7, 0, "role", "student", "Class 11 hosts the farewell for the outgoing Class 12 batch in the auditorium."),
        ):
            d = fn.get(t)
            if not d:
                continue
            title = t if t != "Annual Day - 'Rangotsava'" else "Annual Day: Rangotsava"
            add(title, f"{_long(d)}. {body}", at(d - timedelta(days=lead), 9, 45), d - timedelta(days=lead),
                d + timedelta(days=ends_plus), aud=aud, val=val, pin=t == "Annual Sports Day")
        for name, lead in (("Dasara Break", 10), ("Winter Break", 9)):
            if name in hol:
                s, e = hol[name]
                back = cal.next_school_day(e + timedelta(days=1))
                add(name, f"School is closed from {_short(s)} to {_short(e)} for the {name.lower()} and reopens on "
                          f"{_long(back)}.", at(s - timedelta(days=lead), 12), s - timedelta(days=lead), s)
        add(f"Admissions {y + 1}-{(y + 2) % 100:02d} open",
            f"Enquiries for admission to Nursery to Class 9 and Class 11 for {y + 1}-{(y + 2) % 100:02d} open on "
            "1 October. Siblings of current students are given priority; please tell your friends.",
            at(date(y, 9, 25), 10), date(y, 9, 25), date(y + 1, 1, 31))
        add("Staff meeting — Friday 2 PM",
            "All teaching staff to assemble in the conference room. Agenda: Half-Yearly results, remedial plans "
            "and the Term 2 calendar.", at(cal.next_school_day(date(y, 10, 26)), 9), cal.next_school_day(date(y, 10, 26)),
            _friday(cal.next_school_day(date(y, 10, 26)) + timedelta(days=1)), aud="role", val="staff")
        if y == self.ctx.current.y:
            # The meeting at the end of this term, called this week.
            add("Staff meeting — Friday 2 PM",
                "All teaching staff to assemble in the conference room. Agenda: Unit Test 2 marks entry, Sports Day "
                "duties and the Pre-Board datesheet.", at(date(y, 11, 26), 9, 10), date(y, 11, 26), date(y, 12, 4),
                aud="role", val="staff", pin=True)
        else:
            add("Results and the new session",
                f"Annual results for {S} are declared in the last week of March; report cards are in the app and "
                f"the new session begins on 1 April. Please clear dues before collecting books for {y + 1}-{(y + 2) % 100:02d}.",
                at(date(y + 1, 3, 16), 11), date(y + 1, 3, 16), date(y + 1, 3, 31))
            add("Best wishes for the CBSE board examinations",
                "Our Class 10 and 12 students begin their CBSE board examinations this month. Admit cards are given "
                "out in school. We wish them the very best.", at(date(y + 1, 2, 12), 10), date(y + 1, 2, 12), date(y + 1, 3, 20))
        return out

    # ── holidays and events ring the bell when they are added ────────────────
    def calendar_bells(self) -> None:
        rng = Ctx.rng("comm:calendar")
        for rid, data, created in self.ctx.all("""SELECT id, data, created_at FROM module_records
                                                   WHERE school_id=%s AND module='holidays'
                                                   ORDER BY created_at, data->>'date', data->>'name'""", (self.ctx.school,)):
            name = str(data.get("name") or "Holiday")
            when, until = str(data.get("date") or "")[:10], str(data.get("end_date") or "")[:10]
            if until and until != when:
                when = f"{when} – {until}"
            self.bell(self.everyone, "holiday", f"Holiday: {name}",
                      f"{name}: {when}. Please see the school calendar in the app for details.", rid,
                      created.astimezone(IST), rng, exclude=self.ctx.principal)
            self.ctx.count("holiday bells")
        for rid, data, created in self.ctx.all("""SELECT id, data, created_at FROM module_records
                                                   WHERE school_id=%s AND module='events'
                                                   ORDER BY created_at, data->>'date', data->>'title'""", (self.ctx.school,)):
            groups = set()
            for part in str(data.get("audience") or "").split(","):
                w = part.strip().lower()
                groups |= {g for p, g in (("student", "student"), ("teacher", "staff"), ("staff", "staff"),
                                          ("employee", "staff"), ("parent", "parent")) if w.startswith(p)}
            if not groups:
                continue
            day = str(data.get("date") or "")[:10]
            if day < created.astimezone(IST).date().isoformat():
                continue
            users = []
            for g in sorted(groups):
                users += self.audience("role", g)
            body = " · ".join(p for p in (day, str(data.get("venue") or ""), str(data.get("description") or "")) if p)
            self.bell(users, "event", f"Event: {data.get('title') or data.get('name')}", body[:280], rid,
                      created.astimezone(IST), rng, exclude=self.ctx.principal)

    # ── newsletters ──────────────────────────────────────────────────────────
    def newsletters(self) -> None:
        rng = Ctx.rng("comm:newsletters")
        houses = ["Aravalli", "Nilgiri", "Shivalik", "Vindhya"]
        for yr in self.ctx.years:
            y, S = yr.y, yr.name
            fn = {t: d for t, d, _x in cal.FUNCTIONS.get(S, [])}
            champ = houses[(y - 2024 + 1) % 4]
            issues = [
                (f"Green Valley Times — June {y}", date(y, 6, 26),
                 f"Welcome to {S}. We began the session with new class libraries in every primary section and a "
                 f"refreshed science lab timetable for Classes 6 to 8.\n\n"
                 f"Investiture: the new student council took office on {_short(fn.get('Investiture Ceremony', date(y, 6, 20)))}. "
                 f"The head boy and head girl are from Class 12, and each house has a new captain.\n\n"
                 "Coming up: Unit Test 1 in mid-July, the Independence Day assembly and the inter-house debate.\n\n"
                 "A reminder that Term 1 tuition is due by 15 July."),
                (f"Green Valley Times — September {y}", date(y, 9, 4),
                 "Independence Day: Classes 6 to 8 led the flag hoisting, and the primary choir sang in three languages.\n\n"
                 "Unit Test 1 results are in the app. Class teachers have shared remedial plans where needed.\n\n"
                 "Clubs have begun: Eco Club planted forty saplings along the boundary wall, and the Coding Club meets "
                 "every Wednesday.\n\n"
                 "The Half-Yearly Examination datesheet is in the Exams section."),
                (f"Green Valley Times — December {y}", date(y, 12, 18),
                 f"Annual Sports Day: {champ} House won the overall trophy this year. Thank you to the parents who "
                 "cheered from the stands and to the PE department for a smooth morning.\n\n"
                 "Children's Day brought a fun fair run by Class 8 and a talent show for the primary wing.\n\n"
                 f"Rangotsava, our Annual Day, is on {_short(fn.get(RANGOTSAVA, date(y + 1, 1, 23)))}. "
                 "Rehearsals run in the last two periods.\n\nThe winter break begins on 24 December."),
                (f"Green Valley Times — March {y + 1}", date(y + 1, 3, 20),
                 "The Science Exhibition filled the labs and the auditorium with projects from Classes 6 to 12, "
                 "and Rangotsava, our Annual Day, played to a full auditorium.\n\n"
                 "Our Class 10 and 12 students have finished their CBSE board examinations. We wish them well.\n\n"
                 f"Results for {S} are declared in the last week of March. The new session begins on 1 April; books "
                 "and uniforms are available at the school store from 25 March."),
            ]
            for title, pub, body in issues:
                created = self.ctx.at(pub - timedelta(days=1), 16, 20)
                enabled = pub <= self.ctx.today
                if created > self.now:
                    if pub - self.ctx.today > timedelta(days=30):
                        continue
                    created = self.ctx.at(self.ctx.today - timedelta(days=2), 15, 40)   # the next issue, being written
                rid = self.rec("comm-newsletter", {"title": title}, {"publishDate": pub.isoformat(), "body": body,
                                                                    "createDate": _d(created), "enabled": enabled}, created)
                if enabled:
                    self.bell(self.everyone, "newsletter", f"School newsletter: {title}"[:200],
                              f"{pub.isoformat()} · {body}"[:280], rid, created, rng, exclude=self.ctx.principal)

    # ── messages ─────────────────────────────────────────────────────────────
    def messages(self) -> None:
        ctx = self.ctx
        u = self.by_email
        abhinav = ctx.one("SELECT first_name FROM students WHERE user_id=%s",
                          (u.get("student@demo.skolarbot.com"),)) or "my son"
        ptm_t1 = next((d for d in self.ptms.get(ctx.current.name, []) if d.month in (9, 10)), None)
        D = date
        threads = [
            ("parent@demo.skolarbot.com", "meera.iyer@greenvalley.edu", [
                (D(2026, 7, 22), 19, 12, 0, f"Good evening Ma'am. {abhinav} got 15 out of 25 in the Unit Test 1 Maths paper. He says he ran out of time in the last section. How can he practise for speed?"),
                (D(2026, 7, 23), 13, 55, 1, "Good afternoon. He knew the methods; most of the marks went on the word problems, where he skipped steps. I will give him a timed worksheet every Friday till the Half-Yearly. Please have him do it in thirty minutes at home."),
                (D(2026, 7, 23), 20, 5, 0, "Thank you Ma'am, we will make sure he does it."),
                (D(2026, 9, 2), 18, 40, 0, f"Ma'am, {abhinav} was unwell on Monday and missed the Maths class. Is there a worksheet he can take?"),
                (D(2026, 9, 3), 12, 30, 1, "I have sent the worksheet with him today. He can come to me in the activity period on Thursday if he has doubts."),
                *([(ptm_t1, 18, 50, 0, "Thank you for your time at the PTM today. We will follow the revision plan you suggested for Unit Test 2.")] if ptm_t1 else []),
                (D(2026, 11, 27), 19, 45, 0, f"Good evening Ma'am. {abhinav} says the Unit Test 2 papers will be shown in class next week. Can he bring his Maths paper home to show us?"),
            ]),
            ("student@demo.skolarbot.com", "meera.iyer@greenvalley.edu", [
                (D(2026, 8, 18), 16, 20, 0, "Ma'am, in the ratio question you gave in class, is the answer 12:5 or 5:12? My answer is different from Rohan's."),
                (D(2026, 8, 19), 9, 10, 1, "Read the question again: it asks for girls to boys, so 12:5. Bring your working tomorrow and we will check it together."),
                (D(2026, 8, 19), 16, 2, 0, "Got it, thank you Ma'am."),
                (D(2026, 11, 10), 17, 30, 0, "Ma'am, which chapters are there in Unit Test 2?"),
                (D(2026, 11, 11), 8, 45, 1, "The chapters we finished after the Half-Yearly. The list is in the Exams section of the app, with the datesheet."),
            ]),
            ("student@greenvalley.edu", "rohit.menon@greenvalley.edu", [
                (D(2026, 8, 27), 17, 5, 0, "Sir, can I get the sample paper you discussed in class for the Half-Yearly?"),
                (D(2026, 8, 28), 10, 20, 1, "I have given copies to the class representative. Attempt sections A and B first and bring it on Monday."),
                (D(2026, 11, 24), 18, 15, 0, "Sir, will there be extra classes for the Pre-Board in December?"),
                (D(2026, 11, 25), 13, 10, 1, "Yes, on Tuesdays and Thursdays from 1:50 to 2:40 PM, from 1 December till the winter break. A note will go to parents this week."),
                (D(2026, 11, 25), 18, 2, 0, "Thank you sir."),
            ]),
            ("principal@greenvalley.edu", "meera.iyer@greenvalley.edu", [
                (D(2024, 4, 8), 9, 15, 0, "Meera, please share the Mathematics department's class allotment for 2024-25 by Wednesday so the timetable can be closed."),
                (D(2024, 4, 8), 11, 40, 1, "Will do Ma'am. I am keeping Classes 8 and 10 with me as last year."),
                (D(2024, 10, 15), 13, 50, 1, "Ma'am, the Class 10 Half-Yearly Maths results are weaker than last year. I would like to start remedial classes for the students below 40 per cent from next week."),
                (D(2024, 10, 15), 14, 20, 0, "Approved. Use the activity periods on Tuesday and Thursday, and send parents a note through the office."),
                (D(2025, 3, 20), 12, 0, 0, "Thank you for finishing the Class 9 moderation early. Please lead the department's planning meeting on 1 April."),
                (D(2025, 3, 20), 12, 35, 1, "Thank you Ma'am. I will circulate the draft plan before then."),
                (D(2025, 7, 30), 14, 10, 1, "Ma'am, Unit Test 1 marks for all my sections are entered and locked."),
                (D(2025, 7, 30), 14, 40, 0, "Thank you, Meera."),
                (D(2026, 9, 30), 15, 20, 1, "Ma'am, the Half-Yearly papers for 8A, 8B and 8C are evaluated. Marks will be in by Friday."),
                (D(2026, 9, 30), 15, 45, 0, "Thank you, Meera."),
                (D(2026, 11, 26), 15, 40, 0, "Meera, please send me the Unit Test 2 question papers for Class 10 for the record file by Monday."),
            ]),
            ("principal@greenvalley.edu", "rohit.menon@greenvalley.edu", [
                (D(2025, 1, 8), 10, 30, 0, "Rohit, can you coordinate the Science Exhibition on 7 February? Please send me a plan with the projects by class."),
                (D(2025, 1, 8), 13, 0, 1, "Yes Ma'am. I will have the list from Classes 6 to 12 by the 17th."),
                (D(2025, 1, 17), 13, 55, 1, "Ma'am, 46 projects are registered. We need the auditorium and the two senior labs on the day."),
                (D(2025, 1, 17), 14, 30, 0, "Approved. Please book the auditorium with the office."),
                (D(2025, 2, 7), 13, 50, 0, "Very well organised today. Please thank the students and the lab assistants."),
                (D(2026, 1, 13), 10, 0, 0, "Rohit, the same arrangement for the exhibition on 6 February this year?"),
                (D(2026, 1, 13), 11, 5, 1, "Yes Ma'am. Registrations close on 20 January."),
                (D(2026, 11, 20), 11, 15, 1, "Ma'am, may I take Class 10 A to the Visvesvaraya Industrial and Technological Museum on 18 December? The consent forms are ready."),
                (D(2026, 11, 20), 13, 30, 0, "Send the bus requirement and the list of teachers going to the office. I will approve once the bus is confirmed."),
                (D(2026, 11, 23), 10, 0, 1, "Sent to the office today, Ma'am."),
            ]),
            ("principal@greenvalley.edu", "teacher@demo.skolarbot.com", [
                (D(2026, 6, 2), 10, 0, 0, "Welcome to LKG A this year. Please send the settling-in notes for the first two weeks to parents through the app."),
                (D(2026, 6, 2), 12, 30, 1, "Yes Ma'am, I will send them today."),
                (D(2026, 11, 26), 13, 20, 0, "Please confirm the LKG A children's names for the Sports Day drill by Tuesday."),
            ]),
            ("rohit.menon@greenvalley.edu", "meera.iyer@greenvalley.edu", [
                (D(2026, 11, 24), 13, 50, 0, "Meera, could you take my Class 10 A period on Thursday? I am with the Sports Day committee."),
                (D(2026, 11, 24), 14, 5, 1, "Sure, I will take it. Leave the worksheet on my desk."),
            ]),
        ]
        rng = Ctx.rng("comm:messages")
        convs, msgs = [], []
        for a_mail, b_mail, script in threads:
            a, b = u.get(a_mail), u.get(b_mail)
            if not a or not b or not script:
                continue
            pa, pb = sorted([a, b], key=str)
            script = sorted(script, key=lambda m: (m[0], m[1], m[2]))
            first = self.ctx.at(script[0][0], script[0][1], script[0][2])
            last = self.ctx.at(script[-1][0], script[-1][1], script[-1][2])
            cid = ctx.upsert_by("conversations", {"participant_a": pa, "participant_b": pb}, {
                "school_id": ctx.school, "last_message_at": last, "created_at": first, "updated_at": last,
                "archived_a": False, "archived_b": False, "muted_a": False, "muted_b": False,
                "unread_a": False, "unread_b": False})
            convs.append(cid)
            sent = [(self.ctx.at(d, h, m), a if who == 0 else b, body) for d, h, m, who, body in script]
            for i, (when, sender, body) in enumerate(sent):
                other = b if sender == a else a
                # Read when the other side next wrote, or within the day; the last word of
                # a thread from the last two days is still unread.
                reply = next((t for t, s, _ in sent[i + 1:] if s == other), None)
                if reply is not None:
                    read = min(reply, when + timedelta(minutes=rng.randint(20, 600)))
                    read = max(read, when + timedelta(minutes=2))
                elif (self.now - when) > timedelta(days=2):
                    read = when + timedelta(minutes=rng.randint(30, 900))
                else:
                    read = None
                if read and read > self.now:
                    read = None
                msgs.append((ctx.school, cid, sender, body, read, when, when, Jsonb([])))
                self.bell([other], "message", "New message", " ".join(body.split())[:120], cid, when, rng,
                          read=lambda _u, r=read: r)
                ctx.count("messages")
            ctx.count("conversations")
        if convs:
            self.cur.execute("""DELETE FROM messages WHERE conversation_id = ANY(%s)
                                  AND date_trunc('minute', created_at) = created_at""", (convs,))
            ctx.bulk("messages", ["school_id", "conversation_id", "sender_id", "body", "read_at", "created_at",
                                  "updated_at", "attachments"], msgs)

    # ── communication log ────────────────────────────────────────────────────
    def _families(self, yr, students_sql: str = "", args: tuple = ()) -> tuple[int, int, int]:
        """(students, distinct mobile numbers, distinct e-mails) of the families of a session's roll."""
        where = f"AND e.student_id IN ({students_sql})" if students_sql else ""
        sql = f"""WITH st AS (SELECT DISTINCT e.student_id FROM student_enrollments e
                                 WHERE e.academic_year_id=%s {where}),
                       c AS (SELECT s.profile->>'phone' AS phone, s.profile->>'email' AS email FROM students s JOIN st ON st.student_id=s.id
                             UNION ALL
                             SELECT g.phone, g.email FROM guardians g JOIN student_guardians sg ON sg.guardian_id=g.id
                               JOIN st ON st.student_id=sg.student_id)
                  SELECT (SELECT count(*) FROM st),
                         count(DISTINCT right(regexp_replace(phone, '[^0-9]', '', 'g'), 10))
                           FILTER (WHERE length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 10),
                         count(DISTINCT lower(email)) FILTER (WHERE email LIKE '%%@%%' AND email NOT LIKE '%% %%'
                           AND lower(email) NOT LIKE '%%@students.skolarbot.com' AND lower(email) NOT LIKE '%%@parents.skolarbot.com')
                    FROM c"""
        return tuple(self.ctx.all(sql, (yr.id, *args))[0])

    def _staff_contacts(self) -> tuple[int, int]:
        r = self.ctx.all("""SELECT count(DISTINCT phone), count(DISTINCT lower(email)) FROM staff
                             WHERE school_id=%s AND status='active'""", (self.ctx.school,))[0]
        return r[0], r[1]

    def outbound(self) -> None:
        ctx, rng = self.ctx, Ctx.rng("comm:outbound")
        rows: list[tuple] = []
        staff_phones, staff_mails = self._staff_contacts()
        office = self.staff.get("EMP-107", {}).get("user_id") or ctx.principal     # front office has no login: the principal sends
        accounts = ctx.principal

        def send(when: datetime, channel: str, aud: str, val, label: str, template, subject, body: str,
                 phones: int = 0, mails: int = 0, sender=None, recips=None):
            sender = sender or ctx.principal
            when -= timedelta(days=max(0, when.weekday() - 4))
            if when > self.now:
                return
            recipients = recips if recips is not None else self.audience(aud, val)
            delivered = len([r for r in recipients if str(r) != str(sender)])
            if channel == "sms":
                status, detail = "not_configured", NO_SMS.format(n=phones, s="" if phones == 1 else "s")
            elif channel == "email":
                status, detail = "not_configured", NO_EMAIL.format(n=mails, es="" if mails == 1 else "es")
            else:
                status, detail = "sent", IN_APP
            rows.append((ctx.school, sender, channel, aud, val, label, template, subject, body, len(recipients),
                         delivered, status, detail, when, when))
            title = (subject or "").strip() or (template or "").strip() or "Message from your school"
            kind = "diary" if channel == "diary" else "notice"
            self.bell(recipients, kind, title, body[:280], None, when, rng, exclude=sender)
            ctx.count(f"outbound {channel}")

        for yr in ctx.years:
            S, y = yr.name, yr.y
            _n, phones, mails = self._families(yr)
            hol = {name: (s, e or s) for name, s, e, _k in cal.HOLIDAYS.get(S, [])}
            fn = {t: d for t, d, _x in cal.FUNCTIONS.get(S, [])}
            # Session welcome, by e-mail.
            send(ctx.at(yr.start - timedelta(days=3), 10, 5), "email", "school", None, "Whole school",
                 "Welcome to the new session", f"Welcome to the new academic session – {SCHOOL}",
                 f"Dear Parent,\n\nWelcome to the {S} academic session. The calendar, timetable and fee schedule are "
                 f"in the parent app.\n\nRegards,\nPrincipal\n{SCHOOL}", phones, mails + staff_mails)
            # Closures and reopening.
            for name in ("Summer Vacation", "Dasara Break", "Winter Break"):
                if name not in hol:
                    continue
                s, e = hol[name]
                back = cal.next_school_day(e + timedelta(days=1))
                send(ctx.at(cal.prev_school_day(s - timedelta(days=1)), 11, 20), "sms", "school", None, "Whole school",
                     "Holiday Notice", None,
                     f"Dear Parent, the school will remain closed from {_short(s)} to {_short(e)}. Classes resume as per "
                     f"the calendar in the app. - {SCHOOL}", phones + staff_phones)
                send(ctx.at(back - timedelta(days=2), 10, 0), "sms", "school", None, "Whole school",
                     "School Reopening", None,
                     f"Dear Parent, school reopens on {_short(back)}. Buses run on the usual timings. - {SCHOOL}",
                     phones + staff_phones)
            for name in ("Ganesh Chaturthi", "Kannada Rajyotsava", "Balipadyami (Deepavali)", "Makara Sankranti"):
                if name in hol:
                    s, _e = hol[name]
                    send(ctx.at(cal.prev_school_day(s - timedelta(days=1)), 12, 5), "app", "school", None, "Whole school",
                         None, f"Holiday: {name}", f"The school is closed on {_long(s)} for {name}. Classes resume on "
                         f"{_long(cal.next_school_day(s + timedelta(days=1)))}.")
            # Fee reminders: to the families still owing on the day.
            for term, (issued, due) in ((1, (date(y, 6, 15), date(y, 7, 15))), (2, (date(y, 10, 1), date(y, 11, 15)))):
                for when, late in ((due - timedelta(days=5), False), (due + timedelta(days=6), True)):
                    lead = "overdue since" if late else "due on"
                    when = cal.prev_school_day(when)
                    sub = """SELECT i.student_id FROM invoices i
                              WHERE i.school_id=%s AND i.academic_year_id=%s AND i.title LIKE %s
                                AND i.amount - coalesce(i.discount, 0) > coalesce((SELECT sum(p.amount) FROM payments p
                                     WHERE p.invoice_id=i.id AND coalesce(p.paid_on, (p.created_at AT TIME ZONE 'Asia/Kolkata')::date) <= %s), 0)"""
                    args = (ctx.school, yr.id, f"Term {term} Tuition%", when)
                    n, ph, ml = self._families(yr, sub, args)
                    if not n:
                        continue
                    ids = [r[0] for r in ctx.all(sub, args)]
                    recips = self._logins_of(ids)
                    send(ctx.at(when, 10, 40), "sms", "students", None,
                         f"{n} student{'s' if n != 1 else ''} with Term {term} tuition {'overdue' if late else 'due'}",
                         "Fee Reminder", None,
                         f"Dear Parent, Term {term} tuition fees {lead} {_short(due)} are pending. Please pay via the "
                         f"parent app or at the school counter. - {SCHOOL}", ph, ml, sender=accounts, recips=recips)
                    if late:
                        send(ctx.at(when, 11, 5), "email", "students", None,
                             f"{n} student{'s' if n != 1 else ''} with Term {term} tuition overdue", "Fee Reminder",
                             f"Fee reminder – {SCHOOL}",
                             f"Dear Parent,\n\nTerm {term} tuition for {S} was due on {_short(due)} and is still pending. "
                             "You can pay through the parent app (UPI, cards, net banking) or at the fee counter "
                             "between 8:00 AM and 1:00 PM. A late fee applies after the grace period.\n\nIgnore this "
                             f"message if you have already paid.\n\nAccounts Office\n{SCHOOL}", ph, ml,
                             sender=accounts, recips=recips)
            # Datesheets and results.
            for exam in ("Unit Test 1", "Half-Yearly Examination", "Unit Test 2", "Pre-Board Examination", "Annual Examination"):
                win = self.exams.get((S, exam))
                if not win:
                    continue
                s, e, pub = win
                lead = 20 if "Examination" in exam else 10
                aud_label = "Classes 10 and 12" if exam == "Pre-Board Examination" else "Whole school"
                send(ctx.at(cal.prev_school_day(s - timedelta(days=lead)), 14, 15), "email", "school", None, aud_label,
                     "Exam Datesheet", f"{exam} datesheet – {SCHOOL}",
                     f"Dear Parent,\n\nPlease find the datesheet for the {exam} ({_short(s)} to {_short(e)}) in the "
                     "Exams section of the parent app. Papers begin at 8:15 AM; students should reach school by "
                     f"7:50 AM.\n\nRegards,\nOffice of the Principal\n{SCHOOL}", phones, mails)
                if pub:
                    send(ctx.at(pub, 16, 0), "app", "school", None, aud_label, None, f"{exam} results published",
                         f"{exam} results are published. Please see the report card in the app.")
            # PTMs: an SMS a week before and an app reminder the day before.
            for d in self.ptms.get(S, []):
                send(ctx.at(cal.prev_school_day(d - timedelta(days=7)), 12, 30), "sms", "role", "parent", "All parents",
                     "PTM Invitation", None,
                     f"Dear Parent, you are invited to the Parent-Teacher Meeting on {_short(d)} from 8:30 AM. Please "
                     f"meet the class teacher of your ward. - {SCHOOL}", phones)
                send(ctx.at(cal.prev_school_day(d - timedelta(days=1)), 15, 10), "app", "role", "parent", "All parents",
                     None, "Parent-teacher meeting scheduled",
                     f"A parent-teacher meeting has been scheduled for {_long(d)}, 8:30 AM. We look forward to seeing you.")
            # Invitations to the two big functions.
            for t, label in (("Annual Sports Day", "Annual Sports Day"), ("Annual Day - 'Rangotsava'", "Annual Day, Rangotsava")):
                d = fn.get(t)
                if not d:
                    continue
                send(ctx.at(cal.prev_school_day(d - timedelta(days=10)), 11, 45), "email", "role", "parent", "All parents",
                     "Event Invitation", f"You are invited – {SCHOOL}",
                     f"Dear Parent,\n\nWe are delighted to invite you to our {label} on {_long(d)}"
                     f"{', from 8:30 AM on the main ground' if 'Sports' in t else ', at 5:00 PM in the school auditorium'}. "
                     f"Please carry the invitation card sent with your child.\n\nWarm regards,\n{SCHOOL}", phones, mails)
            # Staff circulars.
            send(ctx.at(cal.next_school_day(date(y, 4, 3)), 15, 30), "app", "role", "staff", "All staff", None,
                 "Timetable for the new session", "The class timetables for the new session are published. Please check your periods in the app.")
            send(ctx.at(cal.prev_school_day(date(y, 9, 4)), 9, 5), "app", "role", "staff", "All staff", None,
                 "Teachers' Day", "Teachers' Day is hosted by Class 12. Regular classes end at 11:00 AM; lunch for staff in the conference room.")
            # The one bus breakdown each year that a school always has.
            day = cal.next_school_day(date(y, 8, 6) + timedelta(days=rng.randint(0, 40)))
            n_route = rng.randint(1, 6)
            send(ctx.at(day, 7, 20), "sms", "role", "parent", f"Parents on Route {n_route}", "Transport Delay", None,
                 f"Dear Parent, the school bus is running late today by about 25 minutes. We regret the inconvenience. - {SCHOOL}",
                 rng.randint(48, 66), 0, sender=office)
        self.cur.execute("""DELETE FROM outbound_messages WHERE school_id=%s
                              AND date_trunc('minute', created_at) = created_at""", (ctx.school,))
        self._outbound_rows = rows

    def _logins_of(self, student_ids: list) -> list:
        if not student_ids:
            return []
        rows = self.ctx.all("""SELECT user_id FROM students WHERE id = ANY(%s) AND user_id IS NOT NULL
                               UNION SELECT g.user_id FROM guardians g JOIN student_guardians sg ON sg.guardian_id=g.id
                                WHERE sg.student_id = ANY(%s) AND g.user_id IS NOT NULL""", (student_ids, student_ids))
        return [r[0] for r in rows]

    # ── absence alerts (attendance.py _alert_absences) ────────────────────────
    def absence_alerts(self) -> None:
        ctx, rng = self.ctx, Ctx.rng("comm:absence")
        rule = "Dear Parent, {name} was marked absent today ({date}). Please inform the class teacher if this is unexpected."
        for sid, first, last, parent, d, by, made in ctx.all("""
                SELECT s.id, s.first_name, s.last_name, g.user_id, a.date, a.marked_by, a.created_at
                  FROM attendance a JOIN students s ON s.id=a.person_id
                  JOIN student_guardians sg ON sg.student_id=s.id JOIN guardians g ON g.id=sg.guardian_id
                 WHERE a.school_id=%s AND a.person_type='student' AND a.status='absent' AND g.user_id IS NOT NULL
                   AND a.date >= %s ORDER BY a.date""", (ctx.school, RULES_ON)):
            name = f"{first} {last or ''}".strip()
            when = ctx.at(d, 9, 5 + rng.randint(0, 25))
            made = made.astimezone(IST) if made else None
            if made and made.date() == d and made.second == 0 and made.microsecond == 0:
                when = made
            if when > self.now:
                continue
            body = rule.replace("{name}", name).replace("{date}", str(d))
            subject = f"Absent: {name} ({d})"
            delivered = 0 if by and str(by) == str(parent) else 1
            self._outbound_rows.append((ctx.school, by, "sms", "student", str(sid), f"Parents of {name}", "student_absent",
                                        subject, body, 1, delivered, "not_configured",
                                        f"No SMS gateway is configured (NOTIFY_CHANNELS), so the alert was delivered "
                                        f"in the app only ({delivered} of 1).", when, when))
            self.bell([parent], "attendance", subject, body, sid, when, rng, exclude=by)
            ctx.count("absence alerts")

    # ── front office ─────────────────────────────────────────────────────────
    def front_office(self) -> None:
        self._visitors()
        self._service_requests()
        self._scheduled_services()
        self._invitees()
        self._activities()
        self._biometric()

    def _visitors(self) -> None:
        ctx, rng = self.ctx, Ctx.rng("comm:visitors")
        surnames = ["Sharma", "Reddy", "Nair", "Iyer", "Gowda", "Rao", "Shetty", "Kulkarni", "Menon", "Patil",
                    "Hegde", "Naidu", "Pillai", "Khan", "D'Souza", "Joseph", "Agarwal", "Jain", "Murthy", "Bhat"]
        purposes = [
            ("Admission enquiry", "EMP-107", 25, (20, 45)), ("Meeting the class teacher", None, 18, (15, 40)),
            ("Fee payment at the counter", "EMP-105", 14, (10, 25)), ("Transfer certificate collection", "EMP-104", 4, (15, 30)),
            ("Meeting the Principal", "EMP-000", 6, (20, 50)), ("Vendor - stationery and books supply", "EMP-104", 5, (20, 45)),
            ("Interview - teaching post", "EMP-101", 3, (45, 90)), ("Courier delivery", "EMP-108", 7, (5, 10)),
            ("Bus pass and route change", "EMP-116", 5, (10, 25)), ("Early pick-up of child (medical)", "EMP-113", 6, (10, 20)),
            ("Meeting the counsellor", "EMP-114", 3, (30, 50)), ("Uniform and book store", "EMP-108", 4, (15, 30)),
            ("AMC technician - computer lab", "EMP-115", 2, (60, 150)), ("Water purifier service", "EMP-104", 2, (40, 90)),
        ]
        weights = [p[2] for p in purposes]
        ids = ["Aadhaar"] * 6 + ["Driving Licence"] * 3 + ["PAN", "Voter ID", "Employee ID"]
        start = date(2024, 4, 1)
        teachers = [e for e, r in self.staff.items() if "Teacher" in r["designation"]]
        seen: set = set()
        for d in cal.school_days(start, ctx.today):
            for k in range(rng.choice([0, 1, 1, 2, 2, 3])):
                purpose, host_emp, _w, (lo, hi) = rng.choices(purposes, weights)[0]
                if purpose.startswith("Admission") and not (d.month in (12, 1, 2, 3) or rng.random() < .3):
                    purpose, host_emp, lo, hi = "Meeting the class teacher", None, 15, 40
                if host_emp is None:
                    pool = [e for e in teachers if self.in_post(e, d)]
                    host_emp = rng.choice(pool)
                if host_emp == "EMP-000":
                    host = "Dr. Sunanda Rao (Principal)"
                elif not self.in_post(host_emp, d):
                    host = "Front Office"
                else:
                    host = f"{self.who(host_emp)} ({self.staff[host_emp]['designation'].replace('Senior Teacher — ', 'Teacher — ')})"
                woman = rng.random() < .5
                name = f"{rng.choice(P.WOMEN if woman else P.MEN)} {rng.choice(surnames)}"
                if purpose.startswith(("Vendor", "AMC", "Water", "Courier")):
                    name = f"{rng.choice(P.MEN)} {rng.choice(surnames)}"
                h = rng.choice([8, 8, 9, 9, 10, 10, 11, 11, 12, 13, 14])
                if purpose.startswith(("Meeting the class", "Meeting the coun")):
                    h = rng.choice([13, 13, 14, 14, 9])
                mm = rng.randint(0, 11) * 5
                t_in = datetime.combine(d, time(h, mm))
                t_out = t_in + timedelta(minutes=rng.randint(lo, hi))
                idt = rng.choice(ids)
                idn = {"Aadhaar": lambda: f"XXXX XXXX {rng.randint(1000, 9999)}",
                       "Driving Licence": lambda: f"KA{rng.choice(['03', '53', '01', '05'])} {2008 + rng.randint(0, 15)}{rng.randint(1000000, 9999999)}",
                       "PAN": lambda: f"{''.join(rng.choice('ABCDEFGHJKLMNPRSTUVWXYZ') for _ in range(3))}P{rng.choice('ABCDEFGHKLMNRS')}{rng.randint(1000, 9999)}{rng.choice('ABCDEFGHJKL')}",
                       "Voter ID": lambda: f"{''.join(rng.choice('ABCDEFGHJKLMNPRSTUVWXYZ') for _ in range(3))}{rng.randint(1000000, 9999999)}",
                       "Employee ID": lambda: f"EMP{rng.randint(10000, 99999)}"}[idt]()
                created = ctx.at(d, t_in.hour, t_in.minute)
                if created > self.now:
                    continue
                if (name, d) in seen:
                    continue
                seen.add((name, d))
                self.many("visitors", {"name": name, "visit_date": d.isoformat(),
                    "phone": P.mobile(rng), "purpose": purpose, "host": host, "id_type": idt, "id_number": idn,
                    "in_time": t_in.strftime("%H:%M"), "out_time": t_out.strftime("%H:%M")}, created)

    def _service_requests(self) -> None:
        ctx, rng = self.ctx, Ctx.rng("comm:service")
        items = [
            ("Projector not switching on in {room}", "IT"), ("Wi-Fi drops in the staff room", "IT"),
            ("Printer jam in the exam cell", "IT"), ("Smart board pen not working in {room}", "IT"),
            ("Ceiling fan noisy in {room}", "Facilities"), ("Tube light flickering in {room}", "Facilities"),
            ("Leaking tap in the first-floor girls' washroom", "Facilities"), ("Broken desk in {room}", "Facilities"),
            ("Door latch broken in {room}", "Facilities"), ("Classroom deep cleaning after the exhibition", "Housekeeping"),
            ("Drinking water cooler not cooling, ground floor", "Facilities"), ("Clear dry leaves from the main ground drain", "Housekeeping"),
            ("Bus seat torn on Route {route}", "Transport"), ("Bus AC vent rattling on Route {route}", "Transport"),
            ("Stage curtains need repair in the auditorium", "Other"), ("Notice board glass cracked near the office", "Facilities"),
            ("Mosquito problem near the junior block", "Housekeeping"), ("Lab exhaust fan not working (Chemistry)", "Facilities"),
        ]
        rooms = [f"G-{lv:02d}{s}" for lv in range(1, 6) for s in "AB"] + [f"F-{lv:02d}{s}" for lv in range(6, 13) for s in "AB"]
        requesters = ["EMP-104", "EMP-108", "EMP-115", "EMP-116", "EMP-110", "EMP-101", "EMP-107"]
        d, i = date(2024, 4, 8), 0
        while d <= ctx.today:
            d = cal.next_school_day(d + timedelta(days=rng.randint(6, 15)))
            if d > ctx.today:
                break
            title_t, cat = rng.choice(items)
            title = title_t.format(room=rng.choice(rooms), route=rng.randint(1, 6))
            age = (ctx.today - d).days
            status = "Closed" if age > 45 else "Resolved" if age > 12 else rng.choice(["Open", "In Progress", "Resolved"])
            by = next((e for e in rng.sample(requesters, len(requesters)) if self.in_post(e, d)), "EMP-104")
            self.rec("service-requests", {"title": title, "requested_on": d.isoformat()},
                     {"category": cat, "requested_by": self.who(by), "status": status}, ctx.at(d, 10, 15 + (i % 8) * 5))
            i += 1

    def _scheduled_services(self) -> None:
        ctx = self.ctx
        plan = [("Fire extinguisher refilling and inspection", "SafeGuard Fire Services", 12, date(2024, 6, 10)),
                ("RO water purifier servicing (all coolers)", "AquaPure Systems, Whitefield", 3, date(2024, 5, 20)),
                ("Pest control - whole campus", "Hi-Tech Pest Solutions", 3, date(2024, 5, 25)),
                ("DG set servicing", "Kirloskar authorised service, KR Puram", 6, date(2024, 7, 6)),
                ("CCTV and DVR maintenance", "VisionTech Security", 6, date(2024, 9, 14)),
                ("Overhead water tank cleaning", "CleanTank Services", 6, date(2024, 5, 18)),
                ("School bus fitness and emission check", "RTO-approved workshop, KR Puram", 12, date(2024, 5, 15))]
        for service, vendor, months, first in plan:
            dues, d = [], first
            while True:
                due = cal.next_school_day(d) if d.weekday() >= 5 else d
                dues.append(due)
                if due > ctx.today:
                    break
                m = d.month - 1 + months
                d = date(d.year + m // 12, m % 12 + 1, min(d.day, 28))
            past = [x for x in dues if x <= ctx.today]
            # The tank cleaning due last month was never done: the vendor has not come back.
            stuck = "tank" in service and past and (ctx.today - past[-1]).days <= 45
            for due in (past if stuck else dues):
                status = "Scheduled" if due > ctx.today else ("Overdue" if stuck and due == past[-1] else "Done")
                self.rec("scheduled-services", {"service": service, "next_date": due.isoformat()},
                         {"vendor": vendor, "status": status},
                         ctx.at(min(due - timedelta(days=21), ctx.today - timedelta(days=1)), 11, 0))

    def _invitees(self) -> None:
        ctx, rng = self.ctx, Ctx.rng("comm:invitees")
        guests = [("Dr. Ramesh Kulkarni", "Retired Principal, chief guest"), ("Ms. Lakshmi Narayan", "Managing Committee member"),
                  ("Mr. Prakash Gowda", "Ward Corporator's office"), ("Ms. Farah Siddiqui", "Alumni Association president"),
                  ("Mr. Anand Rao", "PTA president"), ("Dr. Shobha Hegde", "Paediatrician, school health panel"),
                  ("Mr. Joseph Thomas", "District athletics coach"), ("Ms. Deepa Menon", "Managing Committee secretary")]
        for yr in ctx.years:
            fn = {t: d for t, d, _x in cal.FUNCTIONS.get(yr.name, [])}
            for t in ("Annual Sports Day", "Annual Day - 'Rangotsava'"):
                d = fn.get(t)
                if not d:
                    continue
                sent = d - timedelta(days=18)
                if sent > ctx.today:
                    continue
                picks = rng.sample(guests, 5)
                for name, role in picks:
                    if d < ctx.today:
                        rsvp = "Confirmed" if rng.random() < .8 else "Declined"
                    else:
                        rsvp = rng.choice(["Invited", "Confirmed", "Confirmed"])
                    self.rec("invitees", {"name": name, "event": f"{t.replace(' - ', ': ')} {yr.name}"},
                             {"contact": P.mobile(Ctx.rng(f"invitee:{name}")), "rsvp": rsvp, "note": role},
                             ctx.at(sent, 12, 0))

    def _activities(self) -> None:
        ctx = self.ctx
        clubs = [("Eco Club", "Club", "Wednesday, 1:05 - 1:45 PM", "EMP-025"),
                 ("Science Club", "Club", "Thursday, 1:05 - 1:45 PM", "EMP-007"),
                 ("Coding Club", "Club", "Wednesday, 1:05 - 1:45 PM", "EMP-028"),
                 ("Quiz Club", "Club", "Friday, 1:05 - 1:45 PM", "EMP-022"),
                 ("Mathematics Olympiad Circle", "Club", "Tuesday, 1:05 - 1:45 PM", "EMP-001"),
                 ("Football", "Sports", "Monday and Thursday, 1:50 - 2:40 PM", "EMP-038"),
                 ("Basketball", "Sports", "Tuesday and Friday, 1:50 - 2:40 PM", "EMP-039"),
                 ("Athletics", "Sports", "Wednesday, 1:50 - 2:40 PM", "EMP-041"),
                 ("Yoga", "Sports", "Friday, 8:00 - 8:40 AM (Classes 3-8)", "EMP-040"),
                 ("School Choir", "Music", "Tuesday, 1:05 - 1:45 PM", "EMP-036"),
                 ("Bharatanatyam", "Dance", "Thursday, 1:50 - 2:40 PM", "EMP-037"),
                 ("Drama Club", "Drama", "Friday, 1:05 - 1:45 PM", "EMP-011"),
                 ("Debate Society", "Debate", "Monday, 1:05 - 1:45 PM", "EMP-013"),
                 ("Art Club", "Art", "Wednesday, 1:05 - 1:45 PM", "EMP-033"),
                 ("Hindi Sahitya Sabha", "Club", "Thursday, 1:05 - 1:45 PM", "EMP-017")]
        for name, cat, sched, emp in clubs:
            if emp not in self.staff:
                continue
            self.rec("activities", {"name": name}, {"category": cat, "schedule": sched, "incharge": self.who(emp)},
                     ctx.at(date(2024, 6, 7), 11, 30))

    def _biometric(self) -> None:
        ctx = self.ctx
        devices = [("Main Gate Staff Entry", "Main gate, security cabin", "Face", "Active"),
                   ("Admin Block", "Ground floor, outside the office", "Fingerprint", "Active"),
                   ("Senior Wing", "First floor lobby, F block", "Fingerprint", "Active"),
                   ("Transport Bay", "Bus parking, driver room", "RFID / Card", "Active"),
                   ("Old Admin Block (replaced)", "Ground floor, old office", "Fingerprint", "Inactive")]
        for i, (name, loc, kind, st) in enumerate(devices):
            self.rec("biometric", {"device_name": name}, {"location": loc, "type": kind, "status": st},
                     ctx.at(date(2024, 3, 26) if i != 1 else date(2025, 6, 2), 15, 10 + i))
        # Punches for the last two weeks, from staff attendance as it stands.
        rng = Ctx.rng("comm:punches")
        days = [d for d in cal.school_days(ctx.today - timedelta(days=16), ctx.today - timedelta(days=1))]
        if not days:
            return
        rows = ctx.all("""SELECT a.date, a.status, s.first_name || ' ' || s.last_name, s.designation
                            FROM attendance a JOIN staff s ON s.id=a.person_id
                           WHERE a.school_id=%s AND a.person_type='staff' AND a.date = ANY(%s)
                             AND a.status IN ('present','late') ORDER BY a.date, s.employee_no""", (ctx.school, days))
        for d, st, person, desig in rows:
            dev = ("Transport Bay" if desig in ("Bus Driver", "Transport In-charge") else
                   "Admin Block" if not ("Teacher" in desig or desig == "Lab Assistant") else
                   rng.choice(["Main Gate Staff Entry", "Main Gate Staff Entry", "Senior Wing"]))
            base = 6 * 60 + 35 if dev == "Transport Bay" else 7 * 60 + 25
            t_in = base + (rng.randint(36, 70) if st == "late" else rng.randint(0, 30))
            t_out = (14 * 60 + 55 if dev == "Transport Bay" else 15 * 60 + 30) + rng.randint(-10, 35)
            for t, way in ((t_in, "In"), (t_out, "Out")):
                hh, mm = divmod(t, 60)
                stamp = ctx.at(d, hh, mm)
                if stamp > self.now:
                    continue
                result = "Success" if rng.random() > .02 else "Failed"
                self.many("attendance-device-logs", {"device": dev, "person": person, "timestamp": stamp.isoformat(),
                                                     "time": f"{hh:02d}:{mm:02d}", "direction": way, "result": result}, stamp)

    # ── write ────────────────────────────────────────────────────────────────
    def flush(self) -> None:
        ctx, cur = self.ctx, self.cur
        cur.execute("""DELETE FROM notifications WHERE school_id=%s AND kind = ANY(%s)
                         AND date_trunc('minute', created_at) = created_at""", (ctx.school, NOTIF_KINDS))
        ctx.bulk("notifications", ["school_id", "user_id", "kind", "title", "body", "reference_id", "read_at",
                                   "created_at", "updated_at"], self.notes)
        ctx.count("notifications", len(self.notes))
        ctx.count("notifications unread", sum(1 for n in self.notes if n[6] is None))
        ctx.bulk("outbound_messages", ["school_id", "sent_by", "channel", "audience_type", "audience_value",
                                       "audience_label", "template", "subject", "body", "recipient_count",
                                       "delivered_count", "provider_status", "provider_detail", "created_at",
                                       "updated_at"], self._outbound_rows)
        for module, ids in self.keep.items():
            cur.execute("""DELETE FROM module_records WHERE school_id=%s AND module=%s AND id <> ALL(%s)
                             AND date_trunc('minute', created_at) = created_at""", (ctx.school, module, list(ids)))
        for module, rows in self.bulk_rows.items():
            cur.execute("""DELETE FROM module_records WHERE school_id=%s AND module=%s
                             AND date_trunc('minute', created_at) = created_at""", (ctx.school, module))
            ctx.bulk("module_records", ["school_id", "module", "data", "created_by", "created_at", "updated_at"], rows)
        for module in MY_MODULES:
            if module not in self.keep and module not in self.bulk_rows:
                cur.execute("""DELETE FROM module_records WHERE school_id=%s AND module=%s
                                 AND date_trunc('minute', created_at) = created_at""", (ctx.school, module))


def _friday(d: date) -> date:
    """The first Friday on or after ``d``."""
    return d + timedelta(days=(4 - d.weekday()) % 7)


def _tpl(name: str, subject: str, body: str) -> dict:
    key = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    return {"key": key, "name": name, "status": "Active", "subject": subject, "emailBody": body, "smsBody": body,
            "updatedAt": datetime(2024, 3, 21, 16, 0, tzinfo=IST).isoformat()}


_SAMPLES = {"student_name": "Asha Verma", "parent_name": "Mr. Verma", "class_name": "Class 6 - A", "roll_no": "12",
            "date": "12 Nov 2026", "time": "10:30 AM", "amount": "Rs 5000", "due_date": "20 Nov 2026",
            "exam_name": "Half Yearly", "school_name": SCHOOL}


def _sample(body: str) -> str:
    return re.sub(r"\{([a-z_]+)\}", lambda m: _SAMPLES.get(m.group(1), m.group(0)), body)


def _plain(body: str) -> str:
    return " ".join(re.sub(r"<[^>]+>", " ", body).split())
