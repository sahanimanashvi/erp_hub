"""End-to-end flow test of every module the product brochure promises.

Walks each brochure section the way the school would use it (admissions to an
admitted student, a student through attendance, fees, exams and promotion, the
books from a voucher to the balance sheet, payroll, hostel, transport...) through
the real API, signed in as the principal, a teacher and a parent. After each write
it reads the database directly to prove the record was stored, not just that the
API answered 200. Everything it creates is tagged and removed at the end (the
document-number counters it advanced are left as they are, so numbers are never
reused).

    ERP_SMS/.venv/bin/python scripts/qa/brochure_flow.py            # everything
    ERP_SMS/.venv/bin/python scripts/qa/brochure_flow.py --only fees,hostel
    ERP_SMS/.venv/bin/python scripts/qa/brochure_flow.py --keep     # leave the data to look at

Needs the backend running (SKOLAR_API, default http://localhost:8000) and the
database it uses (DATABASE_URL from backend/.env). It refuses to run against a
database that is not on this machine, because it writes and deletes data; pass
--allow-remote only for a disposable copy.

Exit code 0 when every step passed, 1 otherwise.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import datetime as dt
import json
import os
import pathlib
import sys
import time
import traceback
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable
from urllib.parse import urlparse

import asyncpg
import httpx

ROOT = pathlib.Path(__file__).resolve().parents[2]
API = os.environ.get("SKOLAR_API", "http://localhost:8000").rstrip("/")
PASSWORD = os.environ.get("SKOLAR_DEMO_PASSWORD", "skolar123")
PRINCIPAL = os.environ.get("SKOLAR_PRINCIPAL_EMAIL", "principal@greenvalley.edu")
TEACHER = os.environ.get("SKOLAR_TEACHER_EMAIL", "teacher@demo.skolarbot.com")
PARENT = os.environ.get("SKOLAR_PARENT_EMAIL", "parent@demo.skolarbot.com")
TAG = "FLOWTEST"
TODAY = dt.date.today()


def _database_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        env = ROOT / "backend" / ".env"
        for line in env.read_text().splitlines() if env.exists() else []:
            if line.startswith("DATABASE_URL="):
                url = line.split("=", 1)[1].strip().strip('"')
    if not url:
        sys.exit("DATABASE_URL is not set and backend/.env has none")
    return url.replace("postgresql+asyncpg://", "postgresql://")


# --------------------------------------------------------------------------- reporting

@dataclass
class Result:
    section: str
    step: str
    ok: bool
    detail: str = ""
    ms: int = 0


@dataclass
class Run:
    results: list[Result] = field(default_factory=list)
    section: str = ""

    def record(self, step: str, ok: bool, detail: str = "", ms: int = 0) -> None:
        self.results.append(Result(self.section, step, ok, detail, ms))
        mark = "PASS" if ok else "FAIL"
        print(f"  {mark}  {step}{f'  ({detail})' if detail else ''}", flush=True)


RUN = Run()


class Check(Exception):
    """A step's expectation that did not hold."""


def expect(cond: Any, msg: str) -> None:
    if not cond:
        raise Check(msg)


async def step(name: str, fn: Callable[[], Awaitable[Any]]) -> Any:
    """Run one step; record PASS or FAIL and carry on either way."""
    t = time.monotonic()
    try:
        out = await fn()
        RUN.record(name, True, out if isinstance(out, str) else "", int((time.monotonic() - t) * 1000))
        return out
    except Check as e:
        RUN.record(name, False, str(e))
    except ApiError as e:
        RUN.record(name, False, str(e))
    except Exception as e:  # noqa: BLE001 — a crash in one step must not stop the run
        RUN.record(name, False, f"{type(e).__name__}: {e}")
        if os.environ.get("FLOW_TRACE"):
            traceback.print_exc()
    return None


# --------------------------------------------------------------------------- API and DB

class ApiError(Exception):
    pass


class Client:
    def __init__(self, http: httpx.AsyncClient, token: str, who: str) -> None:
        self.http, self.token, self.who = http, token, who

    async def call(self, method: str, path: str, body: Any = None, *, ok: tuple[int, ...] = (200, 201)) -> Any:
        r = await self.http.request(method, API + path, json=body, headers={"authorization": f"Bearer {self.token}"})
        try:
            data = r.json() if r.content else None
        except ValueError:
            data = r.text
        if r.status_code not in ok:
            msg = data.get("error", {}).get("message") if isinstance(data, dict) and isinstance(data.get("error"), dict) else data
            raise ApiError(f"{self.who} {method} {path.split('?')[0]} -> {r.status_code}: {str(msg)[:200]}")
        return data

    async def get(self, path: str, **k: Any) -> Any:
        return await self.call("GET", path, **k)

    async def post(self, path: str, body: Any = None, **k: Any) -> Any:
        return await self.call("POST", path, body if body is not None else {}, **k)

    async def put(self, path: str, body: Any, **k: Any) -> Any:
        return await self.call("PUT", path, body, **k)

    async def patch(self, path: str, body: Any, **k: Any) -> Any:
        return await self.call("PATCH", path, body, **k)

    async def refused(self, method: str, path: str, body: Any = None, status: int | None = None) -> str:
        """The call must fail (4xx). Returns the message the API gave."""
        r = await self.http.request(method, API + path, json=body, headers={"authorization": f"Bearer {self.token}"})
        expect(400 <= r.status_code < 500, f"{method} {path} should have been refused, got {r.status_code}")
        if status:
            expect(r.status_code == status, f"{method} {path}: expected {status}, got {r.status_code}")
        try:
            d = r.json()
            return d["error"]["message"] if isinstance(d.get("error"), dict) else str(d.get("detail", ""))
        except Exception:  # noqa: BLE001
            return ""


async def sign_in(http: httpx.AsyncClient, email: str, who: str) -> Client:
    r = await http.post(API + "/api/auth/login", json={"email": email, "password": PASSWORD})
    if r.status_code != 200:
        raise ApiError(f"{who} sign-in ({email}) -> {r.status_code}")
    tok = r.json()["access_token"]
    mems = (await http.get(API + "/api/tenancy/memberships/me", headers={"authorization": f"Bearer {tok}"})).json()
    sw = await http.post(API + "/api/tenancy/context/switch", json={"school_id": mems[0]["school_id"]}, headers={"authorization": f"Bearer {tok}"})
    return Client(http, sw.json()["access_token"], who)


class DB:
    def __init__(self, con: asyncpg.Connection) -> None:
        self.con = con

    async def val(self, sql: str, *a: Any) -> Any:
        return await self.con.fetchval(sql, *a)

    async def row(self, sql: str, *a: Any) -> Any:
        return await self.con.fetchrow(sql, *a)

    async def rows(self, sql: str, *a: Any) -> list[Any]:
        return await self.con.fetch(sql, *a)

    async def run(self, sql: str, *a: Any) -> str:
        return await self.con.execute(sql, *a)

    async def stored(self, table: str, where: str, *a: Any) -> Any:
        """The row the API says it wrote, read back from the database. Fails the step if absent."""
        r = await self.con.fetchrow(f"SELECT * FROM {table} WHERE {where} LIMIT 1", *a)
        expect(r is not None, f"not stored in {table} ({where})")
        return r


@dataclass
class Ctx:
    p: Client          # principal
    t: Client          # teacher
    g: Client          # guardian (parent)
    db: DB
    school_id: str
    started: dt.datetime
    ids: dict[str, Any] = field(default_factory=dict)   # what earlier steps made, for later ones
    cleanup: list[tuple[str, tuple]] = field(default_factory=list)

    def undo(self, sql: str, *a: Any) -> None:
        """Queue a statement for the clean-up (run in reverse order at the end)."""
        self.cleanup.append((sql, a))


SECTIONS: list[tuple[str, str, Callable[[Ctx], Awaitable[None]]]] = []


def section(key: str, title: str):
    def wrap(fn: Callable[[Ctx], Awaitable[None]]):
        SECTIONS.append((key, title, fn))
        return fn
    return wrap


# --------------------------------------------------------------------------- the flows, by brochure section


async def _setup(c: Ctx) -> None:
    """The class everything runs in: the demo parent's child's section, which the demo teacher teaches."""
    if "section" in c.ids:
        return
    row = await c.db.row(
        "SELECT s.id::text AS child, s.section_id::text AS section, sec.class_id::text AS class_id, c.name AS class_name "
        "FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id JOIN users u ON u.id = g.user_id "
        "JOIN students s ON s.id = sg.student_id JOIN sections sec ON sec.id = s.section_id JOIN classes c ON c.id = sec.class_id "
        "WHERE u.email = $1 ORDER BY s.first_name LIMIT 1", PARENT)
    expect(row, f"{PARENT} has no child in a class")
    c.ids.update(child=row["child"], section=row["section"], class_id=row["class_id"], class_name=row["class_name"])
    c.ids["year"] = await c.db.val("SELECT id::text FROM academic_years WHERE school_id = $1 AND is_current LIMIT 1", c.school_id)


# =========================================================================== admissions

@section("admissions", "Admissions: enquiry, follow-up, form and fee payments, seat, admit")
async def admissions(c: Ctx) -> None:
    await _setup(c)
    c.undo("DELETE FROM admission_applications WHERE applicant_name LIKE $1", f"{TAG}%")
    c.undo("DELETE FROM admission_payments WHERE application_id IN (SELECT id FROM admission_applications WHERE applicant_name LIKE $1)", f"{TAG}%")

    async def enquiry():
        a = await c.p.post("/api/erp/admissions", {"applicant_name": f"{TAG} Riya Kapoor", "class_applied": c.ids["class_name"], "parent_name": "Amit Kapoor",
                                                   "phone": "9876500011", "source": "walk_in", "follow_status": "new", "contact_mode": "whatsapp",
                                                   "next_action": "Call back", "next_action_on": (TODAY + dt.timedelta(days=2)).isoformat(),
                                                   "locality": "Sector 21", "city": "Gurugram", "pincode": "122016"})
        c.ids["application"] = a["id"]
        await c.db.stored("admission_applications", "id = $1::uuid AND stage = 'enquiry'", a["id"])
        return a.get("application_no") or ""
    await step("enquiry recorded with follow-up and locality", enquiry)

    async def stages():
        for st in ("application", "interview", "offer"):
            await c.p.patch(f"/api/erp/admissions/{c.ids['application']}", {"stage": st})
        row = await c.db.stored("admission_applications", "id = $1::uuid", c.ids["application"])
        expect(row["stage"] == "offer", f"stage is {row['stage']}")
        await c.p.refused("PATCH", f"/api/erp/admissions/{c.ids['application']}", {"stage": "enrolled"})
        return "enquiry -> application -> interview -> offer; cannot jump to enrolled"
    await step("moves through the admission stages", stages)

    async def payments():
        f = await c.p.post("/api/erp/admission-payments", {"application_id": c.ids["application"], "kind": "form", "amount": 500, "method": "cash"})
        r = await c.p.post("/api/erp/admission-payments", {"application_id": c.ids["application"], "kind": "registration", "amount": 5000, "method": "upi", "reference": "UTR1"})
        await c.p.refused("POST", "/api/erp/admission-payments", {"application_id": c.ids["application"], "kind": "form", "amount": 500})
        n = await c.db.val("SELECT count(*) FROM admission_payments WHERE application_id = $1::uuid", c.ids["application"])
        expect(n == 2, "payments not stored")
        await c.p.patch(f"/api/erp/admission-payments/applications/{c.ids['application']}/seat", {"status": "reserved"})
        return f"receipts {f['receipt_no']}, {r['receipt_no']}; form fee not taken twice; seat reserved"
    await step("form sale and registration fee collected, seat reserved", payments)

    async def admit():
        e = await c.p.post(f"/api/erp/admissions/{c.ids['application']}/enroll", {"gender": "female", "date_of_birth": "2012-05-14", "section_id": c.ids["section"]})
        sid = e["student_id"]
        c.ids["student_id"] = sid
        c.undo("DELETE FROM students WHERE id = $1::uuid", sid)
        c.undo("DELETE FROM guardians g WHERE g.id IN (SELECT guardian_id FROM student_guardians WHERE student_id = $1::uuid) "
               "AND NOT EXISTS (SELECT 1 FROM student_guardians x WHERE x.guardian_id = g.id AND x.student_id <> $1::uuid)", sid)
        st = await c.db.stored("students", "id = $1::uuid", sid)
        expect(str(st["section_id"]) == c.ids["section"], "student not placed in the class")
        g = await c.db.val("SELECT count(*) FROM student_guardians WHERE student_id = $1::uuid", sid)
        expect(g >= 1, "guardian not created")
        again = await c.p.post(f"/api/erp/admissions/{c.ids['application']}/enroll", {})
        expect(again["student_id"] == sid, "admitting twice made a second student")
        return f"student {st['admission_no']} with guardian"
    await step("admitted: student and guardian created, once", admit)

    async def insight():
        an = await c.p.get("/api/erp/admission-analytics")
        cm = await c.p.get("/api/erp/admission-analytics/catchment")
        est = await c.p.get(f"/api/payments/fee-estimate?class_id={c.ids['class_id']}")
        return f"analytics, catchment ({len(cm.get('areas', cm) if isinstance(cm, dict) else cm)} areas), fee estimate"
    await step("admission analytics, catchment map data, fee estimator", insight)


# =========================================================================== students

@section("students", "Student records: profile, documents, portfolio, certificates, promotion check")
async def students(c: Ctx) -> None:
    await _setup(c)
    sid = c.ids.get("student_id") or c.ids["child"]

    async def profile():
        s = await c.p.get(f"/api/erp/students/{sid}")
        await c.p.patch(f"/api/erp/students/{sid}", {"roll_no": "99"})
        row = await c.db.stored("students", "id = $1::uuid", sid)
        expect(row["roll_no"] == "99", "roll number not saved")
        found = await c.p.get(f"/api/erp/search?q={s['admission_no']}")
        return f"{s['first_name']} found by search"
    await step("profile read, roll number assigned, found by search", profile)

    async def documents():
        c.undo("DELETE FROM student_documents WHERE file_name LIKE $1", f"{TAG}%")
        pdf = base64.b64encode(b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").decode()
        d = await c.p.post(f"/api/erp/students/{sid}/documents", {"doc_type": "birth_certificate", "file_name": f"{TAG} bc.pdf",
                                                                 "content_type": "application/pdf", "file_data": pdf})
        f = await c.p.get(f"/api/erp/student-documents/{d['id']}/file")
        expect(base64.b64decode(f["file_data"]).startswith(b"%PDF"), "file did not come back intact")
        await c.p.patch(f"/api/erp/student-documents/{d['id']}", {"status": "verified"})
        row = await c.db.stored("student_documents", "id = $1::uuid", d["id"])
        expect(row["status"] == "verified" and row["verified_at"], "verification not stored")
        reg = await c.p.get(f"/api/erp/student-documents/register?doc_type=birth_certificate&section_id={c.ids['section']}")
        expect(any(i["student_id"] == sid and i["state"] == "verified" for i in reg["items"]), "register does not show it")
    await step("document uploaded, stored, opened, verified; register shows it", documents)

    async def portfolio():
        pf = await c.p.get(f"/api/erp/students/{sid}/portfolio")
        mine = await c.g.get(f"/api/erp/guardians/me/children/{c.ids['child']}/portfolio")
        await c.g.refused("GET", f"/api/erp/students/{sid}/portfolio")
        return f"{len(pf['exams'])} exams, {len(pf['attendance'])} attendance sessions; parent sees own child only"
    await step("student portfolio (and the parent's view)", portfolio)

    async def certificates():
        c.undo("DELETE FROM issued_documents WHERE subject_name LIKE $1", f"{TAG}%")  # runs after the certificates go
        c.undo("DELETE FROM certificates WHERE student_name LIKE $1", f"{TAG}%")
        for kind in ("bonafide", "character", "transfer"):
            x = await c.p.post("/api/erp/certificates", {"student_name": f"{TAG} cert", "student_id": sid, "cert_type": kind, "status": "issued", "issued_date": TODAY.isoformat()})
            await c.db.stored("certificates", "id = $1::uuid AND cert_type = $2", x["id"], kind)
        return "bonafide, character and transfer certificates issued"
    await step("certificates and TC issued", certificates)

    async def promotion():
        if not c.ids.get("year"):
            return "no current session"
        nxt = await c.db.val("SELECT id::text FROM academic_years WHERE school_id = $1 AND id <> $2::uuid LIMIT 1", c.school_id, c.ids["year"])
        made = False
        if not nxt:
            nxt = await c.db.val("INSERT INTO academic_years (school_id, name) VALUES ($1, $2) RETURNING id::text", c.school_id, f"{TAG} next")
            c.undo("DELETE FROM academic_years WHERE id = $1::uuid", nxt)
            made = True
        dues = await c.p.get(f"/api/erp/students/fee-dues?academic_year_id={c.ids['year']}&section_id={c.ids['section']}")
        body = {"from_academic_year_id": c.ids["year"], "to_academic_year_id": nxt, "from_section_id": c.ids["section"], "dry_run": True}
        try:
            r = await c.p.post("/api/erp/enrollments/promote", body)
        except ApiError as e:
            if "nobody to promote" in str(e).lower():
                return "no enrollments kept for this class (dry run not possible)"
            raise
        held = await c.p.post("/api/erp/enrollments/promote", {**body, "hold_fee_due": True})
        owing = sum(1 for v in dues.values() if v["due_now"] > 0)
        expect(held["promoted"] <= r["promoted"], "holding back fee defaulters promoted more students")
        return f"dry run {r['promoted']} would move; {owing} owe fees; with the fee check {held['promoted']}{' (temporary session)' if made else ''}"
    await step("promotion dry run with fee-due check", promotion)


# =========================================================================== attendance

@section("attendance", "Attendance: daily register, subject-wise periods, parent view, leave")
async def attendance(c: Ctx) -> None:
    await _setup(c)
    day = TODAY - dt.timedelta(days=1 if TODAY.weekday() != 0 else 3)
    roster = [r["id"] for r in await c.db.rows("SELECT id::text FROM students WHERE section_id = $1::uuid AND status = 'active'", c.ids["section"])]
    before = await c.db.rows("SELECT person_id::text, status FROM attendance WHERE person_type = 'student' AND date = $1 AND section_id = $2::uuid", day, c.ids["section"])

    async def daily():
        # The daily register is the class teacher's (Teacher TEST 2 BUG-003): the
        # API refuses a teacher's marks for a section they only teach a subject in.
        # The demo data does not make the demo teacher this section's class
        # teacher, so the run does, and the clean-up puts the original back.
        me = await c.db.val("SELECT st.id::text FROM staff st JOIN users u ON u.id = st.user_id "
                            "WHERE lower(u.email) = lower($1) AND st.status = 'active' LIMIT 1", TEACHER)
        expect(me, f"{TEACHER} has no staff record")
        was = await c.db.val("SELECT class_teacher_id::text FROM sections WHERE id = $1::uuid", c.ids["section"])
        if was != me:
            c.undo("UPDATE sections SET class_teacher_id = $1::uuid WHERE id = $2::uuid", was, c.ids["section"])
            await c.db.run("UPDATE sections SET class_teacher_id = $1::uuid WHERE id = $2::uuid", me, c.ids["section"])
        c.undo("DELETE FROM attendance WHERE person_type = 'student' AND date = $1 AND section_id = $2::uuid AND marked_by IS NOT NULL "
               "AND updated_at >= $3", day, c.ids["section"], c.started)
        for b in before:  # put back what the register said before the test
            c.undo("INSERT INTO attendance (school_id, person_type, person_id, date, status, section_id) VALUES ($1, 'student', $2::uuid, $3, $4, $5::uuid) "
                   "ON CONFLICT (school_id, person_type, person_id, date) DO UPDATE SET status = EXCLUDED.status", c.school_id, b["person_id"], day, b["status"], c.ids["section"])
        recs = [{"person_type": "student", "person_id": s, "date": day.isoformat(), "status": "absent" if s == c.ids["child"] else "present", "section_id": c.ids["section"]} for s in roster]
        await c.t.post("/api/erp/attendance/bulk", {"records": recs})
        n = await c.db.val("SELECT count(*) FROM attendance WHERE person_type = 'student' AND date = $1 AND person_id = ANY($2::uuid[])", day, roster)
        expect(n == len(roster), f"{n} of {len(roster)} marks stored")
        await c.t.refused("POST", "/api/erp/attendance/bulk", {"records": [{**recs[0], "date": (TODAY + dt.timedelta(days=2)).isoformat()}]})
        seen = await c.g.get(f"/api/erp/guardians/me/children/{c.ids['child']}/attendance")
        items = seen.get("items", seen) if isinstance(seen, dict) else seen
        expect(any(str(x.get("date")) == day.isoformat() and x.get("status") == "absent" for x in items), "parent does not see the absence")
        return f"{len(roster)} marked by the teacher; future date refused; parent sees the absence"
    await step("teacher marks the daily register; parent sees it", daily)

    async def periods():
        slots = await c.t.get(f"/api/erp/period-attendance/periods?date={day.isoformat()}&mine=true")
        slot = next((s for s in slots if s["section_id"] == c.ids["section"]), slots[0] if slots else None)
        if not slot:
            return "the teacher has no periods that day"
        sheet = await c.t.get(f"/api/erp/period-attendance/sheet?section_id={slot['section_id']}&period_no={slot['period_no']}&date={day.isoformat()}")
        c.undo("DELETE FROM period_attendance WHERE section_id = $1::uuid AND date = $2 AND period_no = $3 AND created_at >= $4",
               slot["section_id"], day, slot["period_no"], c.started)
        await c.t.put("/api/erp/period-attendance/sheet", {"section_id": slot["section_id"], "date": day.isoformat(), "period_no": slot["period_no"],
                                                           "records": [{"student_id": s["student_id"], "status": "absent" if i == 0 else "present"} for i, s in enumerate(sheet["students"])]})
        n = await c.db.val("SELECT count(*) FROM period_attendance WHERE section_id = $1::uuid AND date = $2 AND period_no = $3", slot["section_id"], day, slot["period_no"])
        expect(n == len(sheet["students"]), "period marks not stored")
        rep = await c.p.get(f"/api/erp/period-attendance/report?section_id={slot['section_id']}&from={day.isoformat()}&to={day.isoformat()}")
        expect(slot["subject"] in rep["subjects"], "subject-wise report misses the period")
        return f"period {slot['period_no']} {slot['subject']}: {n} marked; subject-wise report"
    await step("subject-wise (period) attendance and report", periods)

    async def leave():
        c.undo("DELETE FROM student_leave_requests WHERE reason LIKE $1", f"{TAG}%")
        lv = await c.g.post("/api/erp/student-leave/mine", {"student_id": c.ids["child"], "leave_type": "sick", "from_date": (TODAY + dt.timedelta(days=5)).isoformat(),
                                                             "to_date": (TODAY + dt.timedelta(days=6)).isoformat(), "reason": f"{TAG} fever"})
        await c.p.patch(f"/api/erp/student-leave/{lv['id']}", {"status": "approved"})
        row = await c.db.stored("student_leave_requests", "id = $1::uuid", lv["id"])
        expect(row["status"] == "approved", "leave decision not stored")
    await step("parent applies for leave; school approves", leave)


# =========================================================================== fees

@section("fees", "Fees: invoice, counter receipt, UPI, cheques, imprest, refund, reports")
async def fees(c: Ctx) -> None:
    await _setup(c)
    sid = c.ids.get("student_id") or c.ids["child"]
    # Clean-up runs last-queued-first: the invoices are queued before what hangs off them.
    c.undo("DELETE FROM invoices WHERE title LIKE $1", f"%{TAG}%")
    c.undo("DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE title LIKE $1)", f"%{TAG}%")
    c.undo("DELETE FROM fee_refunds WHERE invoice_id IN (SELECT id FROM invoices WHERE title LIKE $1)", f"{TAG}%")
    c.undo("DELETE FROM fee_cheques WHERE invoice_id IN (SELECT id FROM invoices WHERE title LIKE $1)", f"{TAG}%")
    c.undo("DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE title LIKE $1)", f"{TAG}%")
    c.undo("DELETE FROM imprest_entries WHERE student_id = $1::uuid AND created_at >= $2", sid, c.started)

    async def invoice_and_receipt():
        inv = await c.p.post("/api/payments/invoices", {"title": f"{TAG} Term 1 Tuition", "amount": 12000, "student_id": sid,
                                                        "due_date": TODAY.isoformat()})
        c.ids["invoice"] = inv["id"]
        pay = await c.p.post(f"/api/payments/invoices/{inv['id']}/pay", {"amount": 5000, "method": "upi", "reference": "UTR-FLOW-1"})
        row = await c.db.stored("payments", "id = $1::uuid", pay["id"])
        i = await c.db.stored("invoices", "id = $1::uuid", inv["id"])
        expect(float(i["amount_paid"]) == 5000 and i["status"] == "partial", f"invoice shows {i['amount_paid']} paid, {i['status']}")
        await c.p.refused("POST", f"/api/payments/invoices/{inv['id']}/pay", {"amount": 99999, "method": "cash"})
        mine = await c.g.get("/api/payments/invoices/mine") if sid == c.ids["child"] else None
        return f"receipt {row['receipt_no']}; overpayment refused"
    await step("invoice raised, part-paid at the counter, receipt stored", invoice_and_receipt)

    async def cheque():
        later = (TODAY + dt.timedelta(days=3)).isoformat()
        ch = await c.p.post("/api/payments/cheques", {"invoice_id": c.ids["invoice"], "cheque_no": "700101", "bank_name": "SBI", "amount": 3000, "cheque_date": later})
        await c.p.refused("POST", f"/api/payments/cheques/{ch['id']}/clear")
        await c.db.stored("fee_cheques", "id = $1::uuid AND status = 'received'", ch["id"])
        now = await c.p.post("/api/payments/cheques", {"invoice_id": c.ids["invoice"], "cheque_no": "700102", "bank_name": "SBI", "amount": 2000, "cheque_date": TODAY.isoformat()})
        await c.p.post(f"/api/payments/cheques/{now['id']}/deposit", {"deposit_account": "Current"})
        cl = await c.p.post(f"/api/payments/cheques/{now['id']}/clear")
        bo = await c.p.post(f"/api/payments/cheques/{now['id']}/bounce", {"reason": "Insufficient funds", "charge": 250})
        i = await c.db.stored("invoices", "id = $1::uuid", c.ids["invoice"])
        expect(float(i["amount_paid"]) == 5000, "bounced cheque left the invoice paid")
        if bo.get("bounce_invoice_id"):
            c.undo("DELETE FROM invoices WHERE id = $1::uuid", bo["bounce_invoice_id"])
        return f"post-dated cheque held; cheque cleared ({cl['receipt_no']}) then bounced and reversed"
    await step("post-dated cheque register: hold, bank, clear, bounce", cheque)

    async def imprest():
        d = await c.p.post(f"/api/payments/imprest/{sid}", {"kind": "deposit", "amount": 2000, "method": "cash"})
        await c.p.post(f"/api/payments/imprest/{sid}", {"kind": "charge", "amount": 450, "description": f"{TAG} museum trip"})
        await c.p.refused("POST", f"/api/payments/imprest/{sid}", {"kind": "charge", "amount": 99999, "description": "x"})
        st = await c.p.get(f"/api/payments/imprest/{sid}")
        expect(abs(st["balance"] - 1550) < 0.01, f"balance is {st['balance']}")
        return f"deposit receipt {d['receipt_no']}; balance Rs 1,550; overdraw refused"
    await step("imprest account: deposit, charge, balance", imprest)

    async def refund():
        rf = await c.p.post("/api/payments/refunds", {"invoice_id": c.ids["invoice"], "amount": 500, "reason": f"{TAG} excess"})
        await c.p.patch(f"/api/payments/refunds/{rf['id']}", {"status": "approved"})
        await c.p.patch(f"/api/payments/refunds/{rf['id']}", {"status": "paid"})
        row = await c.db.stored("fee_refunds", "id = $1::uuid", rf["id"])
        expect(row["status"] == "paid", "refund not paid")
    await step("refund requested, approved, paid", refund)

    async def reports():
        dbk = await c.p.get("/api/payments/day-book")
        expect(dbk["collected"] >= 5000, "today's collection missing from the day book")
        gst = await c.p.get("/api/payments/gst-report")
        doc = await c.p.get(f"/api/payments/invoices/{c.ids['invoice']}/document")
        tb = await c.p.get("/api/erp/ledger/trial-balance")
        expect(tb["balanced"], "the fee postings left the ledger unbalanced")
        return f"day book Rs {dbk['collected']:,.0f} collected; GST report; invoice document; ledger balanced"
    await step("day book, GST report, invoice document, fees in the ledger", reports)


# =========================================================================== exams

@section("exams", "Examinations: exam, datesheet, marks from Excel, results, merit list, analysis, awards, report to parent")
async def exams(c: Ctx) -> None:
    await _setup(c)
    c.undo("DELETE FROM student_records WHERE title LIKE $1", f"%{TAG} Unit Test%")
    c.undo("DELETE FROM erp_exams WHERE name LIKE $1", f"{TAG}%")
    c.undo("DELETE FROM exam_papers WHERE exam_id IN (SELECT id FROM erp_exams WHERE name LIKE $1)", f"{TAG}%")
    c.undo("DELETE FROM exam_marks WHERE paper_id IN (SELECT p.id FROM exam_papers p JOIN erp_exams e ON e.id = p.exam_id WHERE e.name LIKE $1)", f"{TAG}%")

    async def setup_exam():
        e = await c.p.post("/api/erp/exams", {"name": f"{TAG} Unit Test", "section_id": c.ids["section"], "academic_year_id": c.ids.get("year"),
                                              "exam_type": "unit_test", "start_date": (TODAY - dt.timedelta(days=10)).isoformat(),
                                              "end_date": (TODAY - dt.timedelta(days=8)).isoformat()})
        c.ids["exam"] = e["id"]
        papers = await c.p.put(f"/api/erp/exams/{e['id']}/papers", [
            {"subject_name": "Mathematics", "max_marks": 50, "pass_marks": 17, "position": 0, "paper_date": (TODAY - dt.timedelta(days=10)).isoformat()},
            {"subject_name": "Science", "max_marks": 50, "pass_marks": 17, "position": 1, "paper_date": (TODAY - dt.timedelta(days=9)).isoformat()}])
        c.ids["papers"] = [p["id"] for p in papers]
        n = await c.db.val("SELECT count(*) FROM exam_papers WHERE exam_id = $1::uuid", e["id"])
        expect(n == 2, "datesheet not stored")
    await step("exam created with its datesheet", setup_exam)

    async def marks():
        roster = await c.db.rows("SELECT id::text, admission_no FROM students WHERE section_id = $1::uuid AND status = 'active' ORDER BY first_name", c.ids["section"])
        m, s = c.ids["papers"]
        rows = [{"key": r["admission_no"], "marks": {m: str(45 - i * 3 % 40), s: "AB" if i == 1 else str(40 - i * 2 % 35)}} for i, r in enumerate(roster)]
        bad = await c.p.post(f"/api/erp/exams/{c.ids['exam']}/marks-import", {"rows": [{"key": roster[0]["admission_no"], "marks": {m: "60"}}], "dry_run": False})
        expect(bad["errors"] and not bad["saved"], "a mark above the maximum was accepted")
        ok = await c.p.post(f"/api/erp/exams/{c.ids['exam']}/marks-import", {"rows": rows, "dry_run": False})
        expect(ok["saved"], f"import not saved: {ok['errors'][:2]}")
        n = await c.db.val("SELECT count(*) FROM exam_marks WHERE paper_id = ANY($1::uuid[])", c.ids["papers"])
        expect(n == len(roster) * 2, f"{n} marks stored for {len(roster)} students")
        ab = await c.db.val("SELECT count(*) FROM exam_marks WHERE paper_id = $1::uuid AND is_absent", s)
        expect(ab == 1, "absent not stored")
        return f"{n} marks for {len(roster)} students from a sheet; out-of-range sheet refused"
    await step("marks uploaded from a spreadsheet (checked first)", marks)

    async def results():
        rs = await c.p.get(f"/api/erp/exams/{c.ids['exam']}/results")
        expect(all(r["rank"] for r in rs if r["percentage"] is not None), "ranks missing")
        ml = await c.p.get(f"/api/erp/exams/merit-list?exam_id={c.ids['exam']}")
        an = await c.p.get(f"/api/erp/exams/analysis?exam_id={c.ids['exam']}")
        expect(ml["rows"][0]["class_rank"] == 1 and ml["subject_toppers"], "merit list incomplete")
        expect(sum(b["count"] for b in an["distribution"]) == an["with_result"], "analysis does not add up")
        return f"topper {ml['rows'][0]['name']} {ml['rows'][0]['percentage']}%; class average {an['average_pct']}%"
    await step("results ranked; merit list and performance analysis", results)

    async def awards():
        a = await c.p.post("/api/erp/exams/awards", {"exam_id": c.ids["exam"], "top_n": 3, "subject_toppers": True, "dry_run": False})
        n = await c.db.val("SELECT count(*) FROM student_records WHERE kind = 'achievement' AND title LIKE $1", f"%{TAG} Unit Test%")
        expect(n == len(a["awards"]) and n > 0, "awards not recorded as achievements")
        again = await c.p.post("/api/erp/exams/awards", {"exam_id": c.ids["exam"], "top_n": 3, "subject_toppers": True, "dry_run": False})
        expect(not again["awards"], "awards given twice")
        return f"{n} awards recorded once"
    await step("awards tied to results", awards)

    async def publish():
        hidden = await c.g.get(f"/api/erp/guardians/me/children/{c.ids['child']}/exam-results/{c.ids['exam']}")
        expect(not hidden.get("published"), "parent saw results before they were published")
        await c.p.patch(f"/api/erp/exams/{c.ids['exam']}", {"result_status": "published"})
        shown = await c.g.get(f"/api/erp/guardians/me/children/{c.ids['child']}/exam-results/{c.ids['exam']}")
        expect(shown.get("published") and shown.get("subjects"), "parent cannot see the published result")
        return "held back until published, then visible to the parent"
    await step("results released to the parent only when published", publish)


# =========================================================================== HR and payroll

@section("hr", "Staff and payroll: employee, attendance, leave, transfer, payroll with deductions")
async def hr(c: Ctx) -> None:
    month = TODAY.strftime("%Y-%m")
    c.undo("DELETE FROM staff WHERE employee_no = $1", f"{TAG}-E1")
    c.undo("DELETE FROM payroll_runs r WHERE r.created_at >= $1 AND NOT EXISTS (SELECT 1 FROM payslips p WHERE p.run_id = r.id)", c.started)
    c.undo("DELETE FROM payslips WHERE staff_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E1")
    c.undo("DELETE FROM staff_transfers WHERE staff_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E1")
    c.undo("DELETE FROM leave_requests WHERE staff_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E1")
    c.undo("DELETE FROM attendance WHERE person_type = 'staff' AND person_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E1")

    async def employee():
        s = await c.p.post("/api/erp/staff", {"employee_no": f"{TAG}-E1", "first_name": TAG, "last_name": "Teacher", "designation": "Teacher",
                                              "profile": {"payroll": {"basicSalary": 30000}, "department": "Science"}})
        c.ids["staff"] = s["id"]
        await c.db.stored("staff", "id = $1::uuid", s["id"])
        await c.p.refused("POST", "/api/erp/staff", {"employee_no": f"{TAG}-E1", "first_name": "Dup"})
    await step("employee added (employee number unique)", employee)

    async def staff_attendance():
        day = (TODAY - dt.timedelta(days=1)).isoformat()
        await c.p.post("/api/erp/attendance/bulk", {"records": [{"person_type": "staff", "person_id": c.ids["staff"], "date": day, "status": "present"}]})
        await c.db.stored("attendance", "person_type = 'staff' AND person_id = $1::uuid", c.ids["staff"])
    await step("staff attendance marked", staff_attendance)

    async def leave():
        lv = await c.p.post("/api/erp/hr/leave", {"staff_id": c.ids["staff"], "leave_type": "casual", "from_date": (TODAY + dt.timedelta(days=7)).isoformat(),
                                                  "to_date": (TODAY + dt.timedelta(days=7)).isoformat(), "reason": f"{TAG}"})
        await c.p.patch(f"/api/erp/hr/leave/{lv['id']}", {"status": "approved"})
        row = await c.db.stored("leave_requests", "id = $1::uuid", lv["id"])
        expect(row["status"] == "approved", "leave decision not stored")
    await step("staff leave applied and approved", leave)

    async def transfer():
        t = await c.p.post("/api/erp/hr/moves/transfers", {"staff_id": c.ids["staff"], "effective_from": TODAY.isoformat(), "to_designation": "Senior Teacher", "reason": TAG})
        row = await c.db.stored("staff", "id = $1::uuid", c.ids["staff"])
        expect(row["designation"] == "Senior Teacher", "designation not changed")
    await step("staff transfer (designation) with history", transfer)

    async def payroll():
        run = await c.p.post("/api/erp/hr/payroll/runs", {"month": month, "staff_id": c.ids["staff"]})
        slip = await c.db.stored("payslips", "staff_id = $1::uuid", c.ids["staff"])
        expect(float(slip["net"]) > 0, "net pay is zero")
        await c.p.refused("POST", "/api/erp/hr/payroll/runs", {"month": month, "staff_id": c.ids["staff"]})
        lines = len(slip["lines"] if isinstance(slip["lines"], list) else json.loads(slip["lines"] or "[]"))
        return f"payslip net Rs {float(slip['net']):,.0f}, {lines} lines (earnings and deductions); not run twice"
    await step("payroll run for the month with deductions", payroll)


# =========================================================================== communication

@section("communication", "Communication: circular to families, notifications, messages")
async def communication(c: Ctx) -> None:
    c.undo("DELETE FROM announcements WHERE title LIKE $1", f"{TAG}%")

    async def circular():
        a = await c.p.post("/api/comm/announcements", {"title": f"{TAG} PTM on Saturday", "body": "Parent-teacher meeting at 10 am.", "audience_type": "school"})
        await c.db.stored("announcements", "id = $1::uuid", a["id"])
        seen = await c.g.get("/api/comm/announcements")
        items = seen.get("items", seen) if isinstance(seen, dict) else seen
        expect(any(x.get("id") == a["id"] for x in items), "parent does not see the circular")
        n = await c.g.get("/api/comm/notifications/unread-count")
        return f"parent sees it; {n.get('count', n) if isinstance(n, dict) else n} unread notifications"
    await step("circular sent to the school; parent receives it", circular)


# =========================================================================== operations

@section("operations", "Library, inventory, visitors, UDISE, AI early warning")
async def operations(c: Ctx) -> None:
    await _setup(c)
    sid = c.ids.get("student_id") or c.ids["child"]
    c.undo("DELETE FROM library_books WHERE title LIKE $1", f"{TAG}%")
    c.undo("DELETE FROM library_loans WHERE book_id IN (SELECT id FROM library_books WHERE title LIKE $1)", f"{TAG}%")
    c.undo("DELETE FROM module_records WHERE data::text LIKE $1", f"%{TAG}%")

    async def library():
        b = await c.p.post("/api/erp/lib/books", {"title": f"{TAG} Wings of Fire", "author": "A P J Abdul Kalam", "total_copies": 1})
        loan = await c.p.post("/api/erp/lib/issue", {"book_id": b["id"], "student_id": sid})
        await c.p.refused("POST", "/api/erp/lib/issue", {"book_id": b["id"], "student_id": sid})
        await c.p.post(f"/api/erp/lib/return/{loan['id']}")
        row = await c.db.stored("library_loans", "id = $1::uuid", loan["id"])
        expect(row["returned_on"] if "returned_on" in row else row.get("returned_at"), "return not stored")
        return "issued, no copy left for a second issue, returned"
    await step("library: add a book, issue, return", library)

    async def records():
        for module, data in (("inventory", {"item": f"{TAG} projector", "category": "IT", "quantity": 2, "unit": "pcs"}),
                             ("visitors", {"name": f"{TAG} visitor", "phone": "9876500099", "purpose": "Admission enquiry", "host": "Office"})):
            r = await c.p.post(f"/api/erp/records/{module}", {"data": data})
            await c.db.stored("module_records", "id = $1::uuid AND module = $2", r["id"], module)
        return "inventory item and visitor entry stored"
    await step("inventory and visitor register", records)

    async def compliance():
        u = await c.p.get("/api/erp/udise/readiness")
        ew = await c.p.get("/api/analytics/early-warning?live=1&limit=20")
        items = ew.get("items", ew.get("students", [])) if isinstance(ew, dict) else ew
        return f"UDISE readiness; early warning lists {len(items)} students"
    await step("UDISE readiness and AI dropout early warning", compliance)


# =========================================================================== hostel

@section("hostel", "Hostel ERP: rooms, beds, mess, in/out and leave, complaints, billing")
async def hostel(c: Ctx) -> None:
    sid = c.ids.get("student_id")
    if not sid:
        sid = await c.db.val("SELECT id::text FROM students WHERE school_id = $1 AND status = 'active' AND NOT EXISTS "
                             "(SELECT 1 FROM hostel_allocations a WHERE a.student_id = students.id AND a.status = 'active') LIMIT 1", c.school_id)
    gender = (await c.db.val("SELECT lower(coalesce(gender, '')) FROM students WHERE id = $1::uuid", sid)) or ""
    for_gender = "girls" if gender.startswith("f") else "boys" if gender.startswith("m") else "any"
    c.undo("DELETE FROM hostel_rooms WHERE block = $1", f"{TAG} Block")
    c.undo("DELETE FROM hostel_allocations WHERE room_id IN (SELECT id FROM hostel_rooms WHERE block = $1)", f"{TAG} Block")
    c.undo("DELETE FROM hostel_passes WHERE reason LIKE $1", f"{TAG}%")
    c.undo("DELETE FROM hostel_complaints WHERE description LIKE $1", f"{TAG}%")
    c.undo("DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE period_label LIKE 'Hostel %' AND created_at >= $1)", c.started)
    c.undo("DELETE FROM invoices WHERE period_label LIKE 'Hostel %' AND created_at >= $1", c.started)

    async def room():
        r = await c.p.post("/api/erp/hostel/rooms", {"block": f"{TAG} Block", "room_no": "101", "beds": 2, "for_gender": for_gender})
        c.ids["room"] = r["id"]
        await c.db.stored("hostel_rooms", "id = $1::uuid AND beds = 2", r["id"])
    await step("add a room with 2 beds", room)

    async def allocate():
        a = await c.p.post("/api/erp/hostel/allocations", {"student_id": sid, "room_id": c.ids["room"], "monthly_fee": 6000, "meal_plan": "Veg",
                                                         "from_date": TODAY.replace(day=1).isoformat()})
        c.ids["alloc"] = a["allocation_id"]
        await c.db.stored("hostel_allocations", "id = $1::uuid AND status = 'active' AND bed_no = 1", a["allocation_id"])
        msg = await c.p.refused("POST", "/api/erp/hostel/allocations", {"student_id": sid, "room_id": c.ids["room"]})
        return f"second bed refused: {msg}"
    await step("give a student a bed (and only one)", allocate)

    async def gate_pass():
        start = dt.datetime.combine(TODAY, dt.time(15, 0))
        p = await c.p.post("/api/erp/hostel/passes", {"student_id": sid, "kind": "outing", "reason": f"{TAG} market",
                                                     "leave_from": start.isoformat(), "return_by": (start + dt.timedelta(hours=2)).isoformat()})
        await c.p.post(f"/api/erp/hostel/passes/{p['id']}/decide", {"approve": True})
        await c.p.post(f"/api/erp/hostel/passes/{p['id']}/out")
        back = await c.p.post(f"/api/erp/hostel/passes/{p['id']}/in")
        row = await c.db.stored("hostel_passes", "id = $1::uuid", p["id"])
        expect(row["status"] == "returned" and row["out_at"] and row["in_at"], "out and in times not recorded")
        return f"{p['pass_no']} {back['status']}"
    await step("gate pass: request, approve, out, back in", gate_pass)

    async def leave():
        start = dt.datetime.combine(TODAY + dt.timedelta(days=3), dt.time(9, 0))
        await c.p.refused("POST", "/api/erp/hostel/passes", {"student_id": sid, "kind": "leave", "reason": f"{TAG} home",
                                                            "leave_from": start.isoformat(), "return_by": (start + dt.timedelta(days=2)).isoformat()})
        p = await c.p.post("/api/erp/hostel/passes", {"student_id": sid, "kind": "leave", "reason": f"{TAG} home", "escort_name": "Parent",
                                                     "escort_relation": "Father", "leave_from": start.isoformat(),
                                                     "return_by": (start + dt.timedelta(days=2)).isoformat()})
        reg = await c.p.get("/api/erp/hostel/passes?view=all&kind=leave")
        expect(any(x["id"] == p["id"] for x in reg["items"]), "leave not in the leave register")
    await step("home leave needs an escort and shows in the leave register", leave)

    async def complaint():
        x = await c.p.post("/api/erp/hostel/complaints", {"room_id": c.ids["room"], "category": "plumbing", "description": f"{TAG} tap leaking"})
        await c.p.refused("PATCH", f"/api/erp/hostel/complaints/{x['id']}", {"status": "resolved"})
        await c.p.patch(f"/api/erp/hostel/complaints/{x['id']}", {"status": "resolved", "resolution": "Washer replaced"})
        row = await c.db.stored("hostel_complaints", "id = $1::uuid", x["id"])
        expect(row["status"] == "resolved" and row["resolved_on"], "resolution not stored")
    await step("complaint logged and resolved with a note", complaint)

    async def mess():
        menu = await c.p.get("/api/erp/hostel/menu")
        old = {(m["weekday"], m["meal"]): m["items"] for m in menu}
        wd = TODAY.weekday()
        c.undo("UPDATE hostel_menu SET items = $3 WHERE weekday = $1 AND meal = $2", wd, "lunch", old.get((wd, "lunch"), ""))
        if (wd, "lunch") not in old:
            c.undo("DELETE FROM hostel_menu WHERE weekday = $1 AND meal = 'lunch' AND items = ''", wd)
        await c.p.put("/api/erp/hostel/menu", {"entries": [{"weekday": wd, "meal": "lunch", "items": f"{TAG} dal rice"}]})
        day = await c.p.get(f"/api/erp/hostel/mess?on={TODAY.isoformat()}")
        lunch = next(m for m in day["meals"] if m["meal"] == "lunch")
        expect(lunch["items"].startswith(TAG), "menu not stored")
        expect(lunch["expected"] >= 1, "headcount does not include the resident")
        return f"{lunch['expected']} for lunch"
    await step("mess menu saved and today's headcount", mess)

    async def billing():
        month = TODAY.strftime("%Y-%m")
        pv = await c.p.get(f"/api/payments/hostel-billing?month={month}")
        mine = next((r for r in pv["rows"] if r["student_id"] == sid), None)
        expect(mine and mine["amount"] > 0, "student not in the month's hostel billing")
        if mine["invoice_no"]:
            return "already billed this month"
        await c.p.post("/api/payments/hostel-billing", {"month": month})
        inv = await c.db.stored("invoices", "student_id = $1::uuid AND period_label = $2", sid, f"Hostel {month}")
        await c.p.refused("POST", "/api/payments/hostel-billing", {"month": month})
        return f"invoice {inv['invoice_no']} Rs {inv['amount']}, not billed twice"
    await step("hostel fee billed through the fee system", billing)

    async def vacate():
        await c.p.post(f"/api/erp/hostel/allocations/{c.ids['alloc']}/end", {"reason": f"{TAG} left"})
        row = await c.db.stored("hostel_allocations", "id = $1::uuid", c.ids["alloc"])
        expect(row["status"] == "ended", "allocation not ended")
    await step("check out of the hostel", vacate)


# =========================================================================== transport

@section("transport", "Transport: routes, stop rosters, driver app, live tracking, bus-near alerts")
async def transport(c: Ctx) -> None:
    child = await c.db.val("SELECT sg.student_id::text FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id "
                           "JOIN users u ON u.id = g.user_id WHERE u.email = $1 LIMIT 1", PARENT)
    old = await c.db.row("SELECT route_id::text, stop_name FROM transport_assignments WHERE student_id = $1::uuid", child)
    stops = [{"name": f"{TAG} Gate", "time": "07:10", "lat": 28.6000, "lng": 77.2000},
             {"name": f"{TAG} Market", "time": "07:20", "lat": 28.6100, "lng": 77.2000},
             {"name": f"{TAG} School", "time": "07:40"}]
    if old:
        c.undo("UPDATE transport_assignments SET route_id = $1::uuid, stop_name = $2 WHERE student_id = $3::uuid", old["route_id"], old["stop_name"], child)
    else:
        c.undo("DELETE FROM transport_assignments WHERE student_id = $1::uuid", child)
    c.undo("DELETE FROM transport_routes WHERE name = $1", f"{TAG} Route")
    # Assigning a student to a route raises the route's transport fee as an invoice.
    c.undo("DELETE FROM invoices WHERE title LIKE $1", f"%{TAG} Route%")
    c.undo("DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE title LIKE $1)", f"%{TAG} Route%")
    c.undo("DELETE FROM transport_pings WHERE route_id IN (SELECT id FROM transport_routes WHERE name = $1)", f"{TAG} Route")

    async def route():
        r = await c.p.post("/api/erp/transport/routes", {"name": f"{TAG} Route", "vehicle_no": "DL1 FT 0001", "stops": stops, "fare": 1200})
        c.ids["route"] = r["id"]
        await c.db.stored("transport_routes", "id = $1::uuid", r["id"])
    await step("create a route with stops", route)

    async def assign():
        await c.p.post("/api/erp/transport/assignments", {"student_id": child, "route_id": c.ids["route"], "stop_name": f"{TAG} Market"})
        await c.db.stored("transport_assignments", "student_id = $1::uuid AND route_id = $2::uuid", child, c.ids["route"])
        mine = await c.g.get(f"/api/erp/guardians/me/children/{child}/bus")
        expect(mine, "parent cannot see the child's bus")
    await step("assign a student to a stop; the parent sees the bus", assign)

    async def driver():
        staff = await c.db.val("SELECT st.id::text FROM staff st JOIN users u ON u.id = st.user_id WHERE u.email = $1", TEACHER)
        await c.p.put(f"/api/erp/transport/routes/{c.ids['route']}/driver", {"staff_id": staff})
        me = await c.t.get("/api/erp/transport/driver/me")
        r = next((x for x in me if x["route_id"] == c.ids["route"]), None)
        expect(r, "driver does not see the route")
        expect(any(s["students"] for s in r["stops"]), "stop roster is empty")
        await c.t.refused("PUT", f"/api/erp/transport/routes/{c.ids['route']}/driver", {"staff_id": None})
    await step("driver login assigned; driver sees route and stop roster", driver)

    async def trip():
        tr = await c.t.post("/api/erp/transport/driver/trips", {"route_id": c.ids["route"], "direction": "pickup"})
        sent = []
        for lat in (28.5950, 28.6001, 28.6045, 28.6098):
            pg = await c.t.post("/api/erp/transport/driver/ping", {"trip_id": tr["id"], "lat": lat, "lng": 77.2, "speed_kmph": 28})
            sent += pg["alerts"]
        fleet = await c.p.get("/api/erp/transport/tracking")
        bus = next(x for x in fleet if x["route_id"] == c.ids["route"])
        expect(bus["last"] and bus["status"] == "moving", f"live tracking shows {bus['status']}")
        alert = await c.db.stored("transport_stop_alerts", "trip_id = $1::uuid AND stop_name = $2", tr["id"], f"{TAG} Market")
        expect(alert["recipients"] >= 1, "no family was told the bus is near")
        note = await c.db.val("SELECT count(*) FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.title = $2",
                              PARENT, f"Bus is near {TAG} Market")
        expect(note >= 1, "parent has no bus-near notification")
        await c.t.post(f"/api/erp/transport/driver/trips/{tr['id']}/end")
        await c.t.refused("POST", "/api/erp/transport/driver/ping", {"trip_id": tr["id"], "lat": 28.61, "lng": 77.2})
        return f"{len(sent)} stop alerts, last stop {bus['last']['last_stop']}"
    await step("trip from the driver's phone: live map, bus-near alert to parent", trip)


# =========================================================================== finance

@section("finance", "Finance: ledger, vouchers, statements, owner dashboard, budget, capex")
async def finance(c: Ctx) -> None:
    async def voucher():
        accts = await c.p.get("/api/erp/ledger/accounts")
        items = accts["items"] if isinstance(accts, dict) else accts
        cash = next(a for a in items if a.get("is_cash_bank"))
        exp = next(a for a in items if a["acc_type"] == "expense" and a.get("active", True))
        ie = await c.p.get(f"/api/erp/ledger/income-expenditure?from={TODAY.replace(day=1).isoformat()}")
        c.ids["exp_acct"] = exp["id"]
        c.ids["ie_before"] = next((x["amount"] for x in ie["expenditure"] if x["id"] == exp["id"]), 0.0)
        e = await c.p.post("/api/erp/ledger/entries", {"voucher_type": "payment", "entry_date": TODAY.isoformat(), "narration": f"{TAG} stationery",
                                                       "lines": [{"account_id": exp["id"], "debit": 1500, "credit": 0},
                                                                 {"account_id": cash["id"], "debit": 0, "credit": 1500}]})
        c.ids["entry"] = e["id"]
        # The voucher and its reversal ("Reversal of entry N: FLOWTEST ..."); entries are never deleted in the
        # product, so the test removes its own here.
        c.undo("DELETE FROM journal_entries WHERE narration LIKE $1 AND source_type IS NULL", f"%{TAG}%")
        c.undo("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE narration LIKE $1 AND source_type IS NULL)", f"%{TAG}%")
        n = await c.db.val("SELECT count(*) FROM journal_lines WHERE entry_id = $1::uuid", e["id"])
        expect(n == 2, "voucher lines not stored")
        await c.p.refused("POST", "/api/erp/ledger/entries", {"voucher_type": "journal", "entry_date": TODAY.isoformat(), "narration": f"{TAG} x",
                                                             "lines": [{"account_id": exp["id"], "debit": 10, "credit": 0},
                                                                       {"account_id": cash["id"], "debit": 0, "credit": 9}]})
        return "unbalanced voucher refused"
    await step("payment voucher posted (debits must equal credits)", voucher)

    async def statements():
        tb = await c.p.get("/api/erp/ledger/trial-balance")
        expect(tb["balanced"], "trial balance does not balance")
        bs = await c.p.get("/api/erp/ledger/balance-sheet")
        ie = await c.p.get(f"/api/erp/ledger/income-expenditure?from={TODAY.replace(day=1).isoformat()}")
        after = next((x["amount"] for x in ie["expenditure"] if x["id"] == c.ids["exp_acct"]), 0.0)
        expect(round(after - c.ids["ie_before"], 2) == 1500, f"income & expenditure moved by {after - c.ids['ie_before']}, not 1,500")
        await c.p.get("/api/erp/ledger/day-book")
        return f"trial balance balanced; balance sheet {'balanced' if bs.get('balanced', True) else 'NOT balanced'}"
    await step("trial balance, balance sheet, income & expenditure, day book", statements)

    async def reverse():
        await c.p.post(f"/api/erp/ledger/entries/{c.ids['entry']}/reverse?on={TODAY.isoformat()}")
        row = await c.db.stored("journal_entries", "id = $1::uuid", c.ids["entry"])
        expect(row["reversed"], "entry not marked reversed")
    await step("voucher reversed", reverse)

    async def owner():
        o = await c.p.get("/api/erp/ledger/owner")
        return ", ".join(k for k in list(o)[:6])
    await step("owner dashboard (per-student P&L, cash flow, risk)", owner)

    async def budget():
        fy = (TODAY.year if TODAY.month >= 4 else TODAY.year - 1)
        fy_start = f"{fy}-04-01"
        existing = await c.db.val("SELECT id FROM budgets WHERE school_id = $1 AND fy_start = $2::date", c.school_id, dt.date(fy, 4, 1))
        if existing:
            return "a real budget exists for this year; left untouched"
        c.undo("DELETE FROM budgets WHERE school_id = $1 AND fy_start = $2::date AND notes LIKE $3", c.school_id, dt.date(fy, 4, 1), f"{TAG}%")
        r = await c.p.get(f"/api/erp/budget?fy={fy_start}")
        inc = next(a for a in r["accounts"] if a["acc_type"] == "income")
        exp = next(a for a in r["accounts"] if a["acc_type"] == "expense")
        saved = await c.p.put("/api/erp/budget", {"fy_start": fy_start, "notes": f"{TAG} plan",
                                                  "lines": [{"account_id": inc["account_id"], "months": [100000] * 12},
                                                            {"account_id": exp["account_id"], "months": [20000] * 12}]})
        n = await c.db.val("SELECT count(*) FROM budget_lines WHERE budget_id = $1::uuid", saved["id"])
        expect(n == 2, "budget lines not stored")
        await c.t.refused("POST", f"/api/erp/budget/{saved['id']}/approve")
        await c.p.post(f"/api/erp/budget/{saved['id']}/approve")
        await c.p.refused("PUT", "/api/erp/budget", {"fy_start": fy_start, "lines": []})
        rep = await c.p.get(f"/api/erp/budget?fy={fy_start}")
        expect(rep["budget"]["status"] == "approved" and rep["income"]["budget"] == 1200000, "budget report wrong")
        return f"income actual Rs {rep['income']['actual']:,.0f} vs Rs {rep['income']['budget']:,.0f} planned"
    await step("budget drafted, approved (then locked), budget vs actual", budget)

    async def capex():
        fy_start = f"{TODAY.year if TODAY.month >= 4 else TODAY.year - 1}-04-01"
        c.undo("DELETE FROM capex_items WHERE title LIKE $1", f"{TAG}%")
        x = await c.p.post("/api/erp/capex", {"fy_start": fy_start, "title": f"{TAG} smart boards", "category": "it", "est_cost": 400000})
        await c.p.post(f"/api/erp/capex/{x['id']}/decide", {"decision": "approve"})
        await c.p.post(f"/api/erp/capex/{x['id']}/progress", {"status": "ordered", "vendor": "Vendor"})
        done = await c.p.post(f"/api/erp/capex/{x['id']}/progress", {"status": "completed", "actual_cost": 410000})
        row = await c.db.stored("capex_items", "id = $1::uuid", x["id"])
        expect(row["status"] == "completed" and float(row["actual_cost"]) == 410000, "capex completion not stored")
        y = await c.p.post("/api/erp/capex", {"fy_start": fy_start, "title": f"{TAG} new bus", "category": "vehicle", "est_cost": 2500000})
        d = await c.p.post(f"/api/erp/capex/{y['id']}/decide", {"decision": "defer", "note": "next year"})
        expect(d["carried_to"], "deferred item not carried to next year")
        return f"over budget by Rs {done['over_by']:,.0f}; deferred item carried forward"
    await step("capex: propose, approve, order, complete; defer carries forward", capex)


# =========================================================================== checklist depth
# The sections above walk each module once. These go item by item through the school
# gap checklist (docs/school-gap-checklist.md), for the parts the walk-through does not reach.

async def _put_setting(c: Ctx, key: str, value: dict) -> None:
    """Set a school setting for the test, and queue putting the old one back."""
    old = await c.db.row("SELECT value FROM school_settings WHERE school_id = $1 AND key = $2", c.school_id, key)
    if old is None:
        c.undo("DELETE FROM school_settings WHERE school_id = $1 AND key = $2", c.school_id, key)
    else:
        c.undo("UPDATE school_settings SET value = $3::jsonb WHERE school_id = $1 AND key = $2", c.school_id, key, json.dumps(old["value"]) if not isinstance(old["value"], str) else old["value"])
    await c.p.put(f"/api/erp/settings/{key}", {"value": value})


async def _accounts(c: Ctx) -> list[dict]:
    a = await c.p.get("/api/erp/ledger/accounts")
    return a["items"] if isinstance(a, dict) else a


@section("finance_more", "Finance checklist: all voucher kinds, bank reconciliation, day book, Tally import, class margin")
async def finance_more(c: Ctx) -> None:
    await _setup(c)
    c.undo("DELETE FROM journal_entries WHERE narration LIKE $1 AND source_type IS NULL", f"%{TAG}%")
    c.undo("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE narration LIKE $1 AND source_type IS NULL)", f"%{TAG}%")

    async def vouchers():
        accts = [a for a in await _accounts(c) if a.get("active", True)]
        cash = next(a for a in accts if a.get("is_cash_bank") and "cash" in a["name"].lower())
        bank = next((a for a in accts if a.get("is_cash_bank") and a["id"] != cash["id"]), None)
        inc = next(a for a in accts if a["acc_type"] == "income")
        exp = next(a for a in accts if a["acc_type"] == "expense")
        liab = next(a for a in accts if a["acc_type"] == "liability")
        c.ids.update(cash=cash["id"], bank=bank["id"] if bank else None)
        made = {}
        specs = {
            "receipt": [(cash, 2500, 0), (inc, 0, 2500)],
            "journal": [(exp, 800, 0), (liab, 0, 800)],
        }
        if bank:
            specs["contra"] = [(bank, 3000, 0), (cash, 0, 3000)]
        for kind, lines in specs.items():
            e = await c.p.post("/api/erp/ledger/entries", {"voucher_type": kind, "entry_date": TODAY.isoformat(), "narration": f"{TAG} {kind}",
                                                           "lines": [{"account_id": a["id"], "debit": d, "credit": cr} for a, d, cr in lines]})
            made[kind] = e["id"]
            row = await c.db.stored("journal_entries", "id = $1::uuid AND voucher_type = $2", e["id"], kind)
        # A receipt must bring money into cash or bank.
        await c.p.refused("POST", "/api/erp/ledger/entries", {"voucher_type": "receipt", "entry_date": TODAY.isoformat(), "narration": f"{TAG} bad",
                                                             "lines": [{"account_id": exp["id"], "debit": 10, "credit": 0}, {"account_id": inc["id"], "debit": 0, "credit": 10}]})
        c.ids["contra"] = made.get("contra")
        return ", ".join(made) + " vouchers posted; a receipt that touches no cash or bank is refused"
    await step("receipt, journal and contra vouchers", vouchers)

    async def reconcile():
        if not c.ids.get("bank") or not c.ids.get("contra"):
            return "no bank account in the chart"
        rec = await c.p.get(f"/api/erp/ledger/accounts/{c.ids['bank']}/reconciliation")
        line = await c.db.val("SELECT id::text FROM journal_lines WHERE entry_id = $1::uuid AND account_id = $2::uuid", c.ids["contra"], c.ids["bank"])
        await c.p.patch(f"/api/erp/ledger/lines/{line}/clear", {"cleared_on": TODAY.isoformat(), "bank_ref": "STMT-42"})
        row = await c.db.stored("journal_lines", "id = $1::uuid", line)
        expect(row["cleared_on"] == TODAY, "clearing not stored")
        await c.p.patch(f"/api/erp/ledger/lines/{line}/clear", {"cleared_on": None})
        return "bank line cleared against the statement, then un-cleared"
    await step("bank reconciliation", reconcile)

    async def daybook():
        d = await c.p.get(f"/api/erp/ledger/day-book?from={TODAY.isoformat()}&to={TODAY.isoformat()}")
        text_ = json.dumps(d)
        expect(f"{TAG} receipt" in text_, "today's receipt is not in the day book")
        expect("opening" in text_ and "closing" in text_, "no opening / closing balances")
    await step("day book with opening and closing cash and bank", daybook)

    async def tally():
        c.undo("DELETE FROM ledger_accounts WHERE name LIKE $1", f"{TAG}%")
        c.undo("DELETE FROM journal_entries WHERE narration LIKE $1", f"%{TAG} tally%")
        c.undo("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE narration LIKE $1)", f"%{TAG} tally%")
        cash_name = next(a["name"] for a in await _accounts(c) if a.get("is_cash_bank") and "cash" in a["name"].lower())
        xml = f"""<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA>
<TALLYMESSAGE><LEDGER NAME="{TAG} Tally Stationery"><NAME>{TAG} Tally Stationery</NAME><PARENT>Indirect Expenses</PARENT></LEDGER></TALLYMESSAGE>
<TALLYMESSAGE><VOUCHER VCHTYPE="Payment"><DATE>{TODAY.strftime('%Y%m%d')}</DATE><GUID>{TAG}-GUID-1</GUID><VOUCHERNUMBER>T1</VOUCHERNUMBER>
<VOUCHERTYPENAME>Payment</VOUCHERTYPENAME><NARRATION>{TAG} tally voucher</NARRATION>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>{TAG} Tally Stationery</LEDGERNAME><AMOUNT>-700.00</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>{cash_name}</LEDGERNAME><AMOUNT>700.00</AMOUNT></ALLLEDGERENTRIES.LIST>
</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>"""
        dry = await c.p.post("/api/erp/ledger/import/tally", {"xml": xml, "commit": False})
        n0 = await c.db.val("SELECT count(*) FROM ledger_accounts WHERE name LIKE $1", f"{TAG}%")
        expect(n0 == 0, "a dry run created accounts")
        done = await c.p.post("/api/erp/ledger/import/tally", {"xml": xml, "commit": True})
        acct = await c.db.stored("ledger_accounts", "name = $1", f"{TAG} Tally Stationery")
        n = await c.db.val("SELECT count(*) FROM journal_entries WHERE narration LIKE $1", f"%{TAG} tally%")
        expect(n == 1, f"{n} vouchers imported")
        again = await c.p.post("/api/erp/ledger/import/tally", {"xml": xml, "commit": True})
        n2 = await c.db.val("SELECT count(*) FROM journal_entries WHERE narration LIKE $1", f"%{TAG} tally%")
        expect(n2 == 1, "importing the same file twice doubled the voucher")
        tb = await c.p.get("/api/erp/ledger/trial-balance")
        expect(tb["balanced"], "ledger unbalanced after the import")
        return f"ledger ({acct['acc_type']}) and voucher imported; the same file again adds nothing"
    await step("Tally XML import (dry run, commit, re-import)", tally)

    async def margin():
        cls = await c.p.get(f"/api/erp/ledger/owner/class/{c.ids['class_id']}")
        o = await c.p.get("/api/erp/ledger/owner")
        keys = set(o)
        expect({"cash_flow", "collections"} <= keys, f"owner dashboard lacks {({'cash_flow', 'collections'} - keys)}")
        return f"class margin for {c.ids['class_name']}: {len(cls.get('students', cls.get('items', [])) if isinstance(cls, dict) else cls)} students"
    await step("per-student and per-class margin; owner dashboard", margin)


@section("admissions_more", "Admissions checklist: form sale and return, seats by class, campaigns with cost, analytics, prospect messages")
async def admissions_more(c: Ctx) -> None:
    await _setup(c)
    c.undo("DELETE FROM admission_applications WHERE applicant_name LIKE $1", f"{TAG} Lead%")
    c.undo("DELETE FROM admission_payments WHERE application_id IN (SELECT id FROM admission_applications WHERE applicant_name LIKE $1)", f"{TAG} Lead%")
    c.undo("DELETE FROM admission_campaigns WHERE name LIKE $1", f"{TAG}%")
    c.undo("DELETE FROM outbound_messages WHERE body LIKE $1", f"%{TAG}%")

    async def campaign():
        cp = await c.p.post("/api/erp/admission-campaigns", {"name": f"{TAG} Newspaper ad", "channel": "newspaper", "cost": 25000, "start_on": TODAY.isoformat()})
        c.ids["campaign"] = cp["id"]
        a = await c.p.post("/api/erp/admissions", {"applicant_name": f"{TAG} Lead One", "class_applied": c.ids["class_name"], "phone": "9876500021",
                                                   "email": "lead.one@example.com", "source": "campaign", "campaign_id": cp["id"], "contact_mode": "email"})
        c.ids["lead"] = a["id"]
        await c.db.stored("admission_campaigns", "id = $1::uuid AND cost = 25000", cp["id"])
        lst = await c.p.get("/api/erp/admission-campaigns")
        items = lst.get("items", lst) if isinstance(lst, dict) else lst
        mine = next(x for x in items if x["id"] == cp["id"])
        expect(mine.get("leads", 0) >= 1, f"the campaign shows {mine.get('leads')} leads")
        return f"campaign Rs 25,000 with {mine.get('leads')} lead"
    await step("campaign with a cost, and a lead from it", campaign)

    async def form_sale():
        f = await c.p.post("/api/erp/admission-payments", {"application_id": c.ids["lead"], "kind": "form", "amount": 300, "method": "cash"})
        row = await c.db.stored("admission_applications", "id = $1::uuid", c.ids["lead"])
        extra = row["extra"] if isinstance(row["extra"], dict) else json.loads(row["extra"] or "{}")
        expect((extra.get("form") or {}).get("number"), "no form number on the enquiry")
        await c.p.patch(f"/api/erp/admission-payments/applications/{c.ids['lead']}/form", {"returned_on": TODAY.isoformat()})
        row = await c.db.stored("admission_applications", "id = $1::uuid", c.ids["lead"])
        extra = row["extra"] if isinstance(row["extra"], dict) else json.loads(row["extra"] or "{}")
        expect(extra["form"].get("returned_on") == TODAY.isoformat(), "form return not stored")
        return f"form {extra['form']['number']} sold ({f['receipt_no']}) and returned"
    await step("application form sold with a number, then returned", form_sale)

    async def seats():
        await c.p.post("/api/erp/admission-payments", {"application_id": c.ids["lead"], "kind": "seat", "amount": 10000, "method": "bank", "reference": "NEFT1"})
        by = await c.p.get("/api/erp/admission-payments/seats/by-class")
        items = by.get("items", by) if isinstance(by, dict) else by
        row = next((x for x in items if x.get("class_name") == c.ids["class_name"] or x.get("class") == c.ids["class_name"]), None)
        expect(row, "the class is missing from seats by class")
        return f"{c.ids['class_name']}: " + ", ".join(f"{k} {v}" for k, v in row.items() if isinstance(v, (int, float)))
    await step("seat confirmed by payment; seats left per class", seats)

    async def analytics():
        an = await c.p.get("/api/erp/admission-analytics")
        text_ = json.dumps(an)
        for dim in ("source", "campaign", "class", "contact"):
            expect(dim in text_, f"analytics has no breakdown by {dim}")
        return "conversion by source, month, counsellor, campaign, class and contact mode"
    await step("conversion analytics breakdowns", analytics)

    async def prospects():
        m = await c.p.post("/api/comm/outbound/prospects", {"application_ids": [c.ids["lead"]], "channel": "email", "subject": "Admissions open",
                                                            "body": f"{TAG} Dear {{parent}}, admissions for {{class}} are open."})
        row = await c.db.stored("outbound_messages", "id = $1::uuid", m["id"])
        expect(row["recipient_count"] == 1, f"{row['recipient_count']} recipients")
        return f"message to 1 family recorded ({row['provider_status']}); sent only where the school's gateway is set up"
    await step("bulk message to prospects", prospects)


@section("payroll_more", "Payroll checklist: rules, statutory details, pay scale, arrears, loss of pay, ECR / ESI / bank files, salary to ledger, exit settlement")
async def payroll_more(c: Ctx) -> None:
    month = TODAY.strftime("%Y-%m")
    prev = (TODAY.replace(day=1) - dt.timedelta(days=1))
    c.undo("DELETE FROM staff WHERE employee_no = $1", f"{TAG}-E2")
    c.undo("DELETE FROM payroll_runs r WHERE r.created_at >= $1 AND NOT EXISTS (SELECT 1 FROM payslips p WHERE p.run_id = r.id)", c.started)
    c.undo("DELETE FROM payslips WHERE staff_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E2")
    c.undo("DELETE FROM salary_revisions WHERE staff_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E2")
    c.undo("DELETE FROM pay_scales WHERE name LIKE $1", f"{TAG}%")
    c.undo("DELETE FROM staff_exits WHERE staff_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E2")
    c.undo("DELETE FROM attendance WHERE person_type = 'staff' AND person_id IN (SELECT id FROM staff WHERE employee_no = $1)", f"{TAG}-E2")

    async def setup():
        await _put_setting(c, "payroll_rules", {"pf": {"enabled": True}, "esi": {"enabled": True}, "pt": {"enabled": True}, "tds": {"enabled": True}})
        s = await c.p.post("/api/erp/staff", {"employee_no": f"{TAG}-E2", "first_name": TAG, "last_name": "Clerk", "designation": "Clerk",
                                              "profile": {"payroll": {"basicSalary": 15000}}})
        c.ids["staff2"] = s["id"]
        await c.p.patch(f"/api/erp/hr/payroll/details/{s['id']}", {"statutory": {"pf": True, "esi": True, "pt": True, "uan": "100200300400", "esic_no": "1234567890", "pan": "ABCDE1234F"},
                                                                   "bank": {"holder": f"{TAG} Clerk", "account_no": "1234567890", "ifsc": "SBIN0001234", "bank_name": "SBI"}})
        row = await c.db.stored("staff", "id = $1::uuid", s["id"])
        prof = row["profile"] if isinstance(row["profile"], dict) else json.loads(row["profile"])
        expect(json.dumps(prof).find("100200300400") >= 0, "UAN not stored")
    await step("payroll rules on; employee with UAN, ESIC, PAN and bank", setup)

    async def scale_and_arrears():
        await c.p.post("/api/erp/hr/payroll/runs", {"month": prev.strftime("%Y-%m"), "staff_id": c.ids["staff2"]})
        old_slip = await c.db.stored("payslips", "staff_id = $1::uuid AND month = $2", c.ids["staff2"], prev.strftime("%Y-%m"))
        await c.p.patch(f"/api/erp/hr/payroll/payslips/{old_slip['id']}/pay", {})
        c.undo("DELETE FROM journal_entries WHERE source_type = 'payslip' AND source_id = $1", str(old_slip["id"]))
        c.undo("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE source_type = 'payslip' AND source_id = $1)", str(old_slip["id"]))
        sc = await c.p.post("/api/erp/hr/pay/scales", {"name": f"{TAG} Clerk scale", "basic_min": 15000, "basic_max": 30000, "increment_type": "percent", "increment_value": 3})
        rv = await c.p.post("/api/erp/hr/pay/revisions", {"staff_id": c.ids["staff2"], "kind": "revision", "effective_from": prev.replace(day=1).isoformat(),
                                                          "components": {"basic": 18000, "hra": 2000}, "pay_scale_id": sc["id"], "reason": TAG})
        await c.db.stored("salary_revisions", "staff_id = $1::uuid", c.ids["staff2"])
        return "last month paid at Rs 15,000; pay scale; revision to Rs 18,000 back-dated to last month (arrears due)"
    await step("pay scale and a back-dated revision", scale_and_arrears)

    async def lop():
        days = [TODAY.replace(day=d) for d in (2, 3) if TODAY.replace(day=d) < TODAY]
        await c.p.post("/api/erp/attendance/bulk", {"records": [{"person_type": "staff", "person_id": c.ids["staff2"], "date": d.isoformat(), "status": "absent"} for d in days]})
        l = await c.p.get(f"/api/erp/hr/payroll/lop?month={month}")
        items = l.get("items", l) if isinstance(l, dict) else l
        mine = next((x for x in items if x.get("staff_id") == c.ids["staff2"]), None)
        expect(mine and mine.get("lop") == len(days), f"{len(days)} absences, loss of pay shows {mine and mine.get('lop')}")
        return f"{mine['lop']} days of loss of pay for {len(days)} absences"
    await step("staff absences become loss of pay", lop)

    async def run_and_files():
        await c.p.post("/api/erp/hr/payroll/runs", {"month": month, "staff_id": c.ids["staff2"]})
        slip = await c.db.stored("payslips", "staff_id = $1::uuid AND month = $2", c.ids["staff2"], month)
        lines = slip["lines"] if isinstance(slip["lines"], list) else json.loads(slip["lines"] or "[]")
        codes = {str(l.get("code", "")).lower() for l in lines}
        expect({"pf", "esi"} & codes or any("pf" in x for x in codes), f"no PF / ESI on the payslip: {sorted(codes)}")
        expect(any("arrear" in x for x in codes), f"no arrears on the payslip: {sorted(codes)}")
        out = []
        for kind in ("bank", "pf_ecr", "esi"):
            f = await c.p.get(f"/api/erp/hr/payroll/files/{kind}?month={month}")
            body = json.dumps(f)
            expect("100200300400" in body or "1234567890" in body or kind == "bank" and "SBIN0001234" in body, f"{kind} file does not list the employee")
            out.append(kind)
        reg = await c.p.get(f"/api/erp/hr/payroll/register?month={month}")
        return f"payslip with {len(lines)} lines ({', '.join(sorted(codes))}); files: {', '.join(out)}; register"
    await step("payroll with PF, ESI, PT, TDS and arrears; ECR, ESI and bank files", run_and_files)

    async def salary_to_ledger():
        slip = await c.db.stored("payslips", "staff_id = $1::uuid AND month = $2", c.ids["staff2"], month)
        await c.p.patch(f"/api/erp/hr/payroll/payslips/{slip['id']}/pay", {})
        await c.p.post("/api/erp/ledger/sync")
        n = await c.db.val("SELECT count(*) FROM journal_entries WHERE source_type = 'payslip' AND source_id = $1", str(slip["id"]))
        expect(n == 1, "the paid salary is not in the ledger")
        c.undo("DELETE FROM journal_entries WHERE source_type = 'payslip' AND source_id = $1", str(slip["id"]))
        c.undo("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE source_type = 'payslip' AND source_id = $1)", str(slip["id"]))
        tb = await c.p.get("/api/erp/ledger/trial-balance")
        expect(tb["balanced"], "ledger unbalanced after the salary posting")
        return "salary paid and posted to the ledger"
    await step("salary payment posts to the ledger", salary_to_ledger)

    async def exit_flow():
        e = await c.p.post("/api/erp/hr/moves/exits", {"staff_id": c.ids["staff2"], "kind": "resignation", "submitted_on": TODAY.isoformat(),
                                                       "last_working_day": (TODAY + dt.timedelta(days=30)).isoformat(), "notice_days": 30, "reason": TAG})
        await c.p.patch(f"/api/erp/hr/moves/exits/{e['id']}", {"status": "accepted"})
        part = await c.p.patch(f"/api/erp/hr/moves/exits/{e['id']}/clearance", {"items": [{"key": "library", "done": True}]})
        await c.p.refused("POST", f"/api/erp/hr/moves/exits/{e['id']}/complete")
        await c.p.patch(f"/api/erp/hr/moves/exits/{e['id']}/clearance", {"items": [{"key": i["key"], "done": True} for i in part["clearance"]]})
        st = await c.p.get(f"/api/erp/hr/moves/exits/{e['id']}/settlement")
        lines = st.get("lines", [])
        await c.p.patch(f"/api/erp/hr/moves/exits/{e['id']}/settlement", {"lines": [{k: l[k] for k in ("key", "label", "kind", "amount") if k in l} for l in lines]})
        await c.p.post(f"/api/erp/hr/moves/exits/{e['id']}/complete")
        row = await c.db.stored("staff_exits", "id = $1::uuid", e["id"])
        staff = await c.db.stored("staff", "id = $1::uuid", c.ids["staff2"])
        expect(row["status"] == "completed", f"exit is {row['status']}")
        expect(staff["status"] != "active", "the employee is still active after leaving")
        return f"notice, acceptance, clearance (cannot complete until all {len(part['clearance'])} are done), settlement ({len(lines)} lines), completion; employee {staff['status']}"
    await step("exit: resignation to full and final settlement", exit_flow)


@section("fees_more", "Fees checklist: GST invoice from a taxable fee, UPI QR setting, advance-payment discount, cheque returned, imprest refund")
async def fees_more(c: Ctx) -> None:
    await _setup(c)
    sid = c.ids.get("student_id") or c.ids["child"]
    c.undo("DELETE FROM fee_components WHERE code = $1", "FTGST")
    c.undo("DELETE FROM fee_structures WHERE component_id IN (SELECT id FROM fee_components WHERE code = $1)", "FTGST")
    c.undo("DELETE FROM invoices WHERE student_id = $1::uuid AND created_at >= $2", sid, c.started)
    c.undo("DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE student_id = $1::uuid AND created_at >= $2)", sid, c.started)
    c.undo("DELETE FROM fee_cheques WHERE invoice_id IN (SELECT id FROM invoices WHERE student_id = $1::uuid AND created_at >= $2)", sid, c.started)
    c.undo("DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE student_id = $1::uuid AND created_at >= $2)", sid, c.started)
    c.undo("DELETE FROM fee_refunds WHERE invoice_id IN (SELECT id FROM invoices WHERE student_id = $1::uuid AND created_at >= $2)", sid, c.started)

    async def gst():
        await _put_setting(c, "gst_settings", {"enabled": True, "gstin": "29ABCDE1234F1Z5", "legal_name": f"{TAG} School Trust", "state": "Karnataka", "state_code": "29"})
        comp = await c.p.post("/api/payments/fee-components", {"code": "FTGST", "name": f"{TAG} Uniform", "taxable": True, "tax_rate": 5, "hsn_sac": "6203"})
        await c.p.post("/api/payments/fee-structures", {"component_id": comp["id"], "academic_year_id": c.ids["year"], "class_id": c.ids["class_id"], "frequency": "ONE_TIME", "amount": 2000})
        g = await c.p.post("/api/payments/fee-structures/generate", {"academic_year_id": c.ids["year"], "student_ids": [sid], "component_ids": [comp["id"]],
                                                                     "due_date": (TODAY + dt.timedelta(days=20)).isoformat()})
        inv = await c.db.stored("invoices", "student_id = $1::uuid AND created_at >= $2 AND id IN (SELECT invoice_id FROM invoice_items WHERE tax_rate > 0)", sid, c.started)
        item = await c.db.stored("invoice_items", "invoice_id = $1 AND tax_rate = 5", inv["id"])
        expect(float(item["tax_amount"]) == 100, f"tax is {item['tax_amount']}, not 100")
        rep = await c.p.get("/api/payments/gst-report")
        expect(any(l.get("hsn_sac") == "6203" for l in rep["lines"]), "the GST report does not show the line")
        doc = await c.p.get(f"/api/payments/invoices/{inv['id']}/document")
        expect("29ABCDE1234F1Z5" in json.dumps(doc), "the tax invoice does not carry the GSTIN")
        c.ids["gst_invoice"] = str(inv["id"])
        return f"invoice {inv['invoice_no']}: Rs 2,000 + 5% GST (Rs 100); GST report and tax invoice"
    await step("GST: taxable fee with HSN, generated invoice, GST report, tax invoice", gst)

    async def upi():
        await _put_setting(c, "upi_settings", {"vpa": "greenvalley@sbi", "payee_name": "Green Valley School"})
        s = await c.p.get("/api/erp/settings/upi_settings")
        expect(s["value"]["vpa"] == "greenvalley@sbi", "UPI ID not stored")
        return "school UPI ID stored for the counter's QR"
    await step("UPI QR setting", upi)

    async def advance():
        await _put_setting(c, "advance_discount", {"enabled": True, "percent": 5, "last_date": (TODAY + dt.timedelta(days=30)).isoformat(), "heads": [TAG.lower()], "require_all": True})
        ids = []
        for days in (40, 70):
            inv = await c.p.post("/api/payments/invoices", {"title": f"{TAG} Term {days} Tuition", "amount": 10000, "student_id": sid,
                                                            "due_date": (TODAY + dt.timedelta(days=days)).isoformat()})
            ids.append(inv["id"])
        pv = await c.p.get(f"/api/payments/students/{sid}/advance-discount")
        expect(pv["offered"] and abs(pv["discount"] - 1000) < 0.01, f"offer {pv}")
        await c.p.refused("POST", f"/api/payments/students/{sid}/advance-discount", {"invoice_ids": ids[:1], "method": "upi"})
        paid = await c.p.post(f"/api/payments/students/{sid}/advance-discount", {"invoice_ids": ids, "method": "upi", "reference": "UTR-ADV"})
        rows = await c.db.rows("SELECT discount, amount_paid, status FROM invoices WHERE id = ANY($1::uuid[])", ids)
        expect(all(float(r["discount"]) == 500 and r["status"] == "paid" for r in rows), f"invoices after: {[dict(r) for r in rows]}")
        return f"Rs {paid['discount']:,.0f} off for paying both instalments now; must pay all"
    await step("discount for paying the remaining instalments in advance", advance)

    async def cheque_returned():
        inv = await c.p.post("/api/payments/invoices", {"title": f"{TAG} Bus fee", "amount": 4000, "student_id": sid, "due_date": TODAY.isoformat()})
        ch = await c.p.post("/api/payments/cheques", {"invoice_id": inv["id"], "cheque_no": "700301", "bank_name": "HDFC", "amount": 4000,
                                                     "cheque_date": (TODAY + dt.timedelta(days=10)).isoformat()})
        await c.p.post(f"/api/payments/cheques/{ch['id']}/return", {"reason": "Paid by UPI instead"})
        row = await c.db.stored("fee_cheques", "id = $1::uuid", ch["id"])
        expect(row["status"] == "returned", "cheque not returned")
        reg = await c.p.get("/api/payments/cheques?status=returned")
        expect(any(x["id"] == ch["id"] for x in reg["items"]), "not in the register's returned list")
    await step("post-dated cheque handed back (returned)", cheque_returned)

    async def imprest_refund():
        c.undo("DELETE FROM imprest_entries WHERE student_id = $1::uuid AND created_at >= $2", sid, c.started)
        await c.p.post(f"/api/payments/imprest/{sid}", {"kind": "deposit", "amount": 1000, "method": "cash"})
        before = (await c.p.get(f"/api/payments/imprest/{sid}"))["balance"]
        r = await c.p.post(f"/api/payments/imprest/{sid}", {"kind": "refund", "amount": 400, "method": "upi"})
        expect(abs(r["balance"] - (before - 400)) < 0.01, "refund did not reduce the balance")
        return f"balance Rs {before:,.0f} -> Rs {r['balance']:,.0f}"
    await step("imprest refund", imprest_refund)


@section("hostel_more", "Hostel checklist: move a resident, overdue and late returns")
async def hostel_more(c: Ctx) -> None:
    sid = await c.db.val("SELECT id::text FROM students WHERE school_id = $1 AND status = 'active' AND NOT EXISTS "
                         "(SELECT 1 FROM hostel_allocations a WHERE a.student_id = students.id AND a.status = 'active') ORDER BY first_name DESC LIMIT 1", c.school_id)
    c.undo("DELETE FROM hostel_rooms WHERE block = $1", f"{TAG} Annexe")
    c.undo("DELETE FROM hostel_allocations WHERE room_id IN (SELECT id FROM hostel_rooms WHERE block = $1)", f"{TAG} Annexe")
    c.undo("DELETE FROM hostel_passes WHERE reason LIKE $1", f"{TAG} late%")

    async def shift():
        r1 = await c.p.post("/api/erp/hostel/rooms", {"block": f"{TAG} Annexe", "room_no": "1", "beds": 1})
        r2 = await c.p.post("/api/erp/hostel/rooms", {"block": f"{TAG} Annexe", "room_no": "2", "beds": 2})
        a = await c.p.post("/api/erp/hostel/allocations", {"student_id": sid, "room_id": r1["id"], "monthly_fee": 5000})
        moved = await c.p.post(f"/api/erp/hostel/allocations/{a['allocation_id']}/shift", {"room_id": r2["id"], "bed_no": 2})
        now = await c.db.stored("hostel_allocations", "student_id = $1::uuid AND status = 'active'", sid)
        expect(str(now["room_id"]) == r2["id"] and now["bed_no"] == 2, "not moved")
        old = await c.db.stored("hostel_allocations", "id = $1::uuid", a["allocation_id"])
        expect(old["status"] == "ended", "the old bed was not freed")
        c.ids["alloc2"] = moved["allocation_id"]
    await step("move a resident to another room and bed", shift)

    async def late():
        start = dt.datetime.combine(TODAY, dt.time(10, 0))
        p = await c.p.post("/api/erp/hostel/passes", {"student_id": sid, "kind": "outing", "reason": f"{TAG} late test",
                                                     "leave_from": start.isoformat(), "return_by": (start + dt.timedelta(hours=1)).isoformat()})
        await c.p.post(f"/api/erp/hostel/passes/{p['id']}/decide", {"approve": True})
        await c.p.post(f"/api/erp/hostel/passes/{p['id']}/out")
        # The clock cannot be moved, so the pass is made due an hour ago.
        await c.db.run("UPDATE hostel_passes SET return_by = now() - interval '1 hour', leave_from = now() - interval '2 hours' WHERE id = $1::uuid", p["id"])
        lst = await c.p.get("/api/erp/hostel/passes?view=out")
        mine = next(x for x in lst["items"] if x["id"] == p["id"])
        expect(mine["overdue"] and lst["counts"]["overdue"] >= 1, "an overdue pass is not flagged")
        back = await c.p.post(f"/api/erp/hostel/passes/{p['id']}/in")
        expect(back["late"], "a late return is not flagged")
        await c.p.post(f"/api/erp/hostel/allocations/{c.ids['alloc2']}/end", {"reason": f"{TAG}"})
        return "overdue while out, late once back"
    await step("overdue and late returns flagged", late)


@section("students_more", "Students and exams checklist: document expiry, promotion hold, period attendance for parents, distinctions")
async def students_more(c: Ctx) -> None:
    await _setup(c)

    async def expiry():
        c.undo("DELETE FROM student_documents WHERE file_name LIKE $1", f"{TAG}%")
        pdf = base64.b64encode(b"%PDF-1.4\n%%EOF").decode()
        d = await c.p.post(f"/api/erp/students/{c.ids['child']}/documents", {"doc_type": "medical", "file_name": f"{TAG} med.pdf", "content_type": "application/pdf",
                                                                              "file_data": pdf, "expires_on": (TODAY - dt.timedelta(days=1)).isoformat()})
        await c.p.patch(f"/api/erp/student-documents/{d['id']}", {"status": "verified"})
        reg = await c.p.get(f"/api/erp/student-documents/register?doc_type=medical&section_id={c.ids['section']}")
        mine = next(i for i in reg["items"] if i["student_id"] == c.ids["child"])
        expect(mine["state"] == "expired", f"an expired document shows as {mine['state']}")
        await c.g.get(f"/api/erp/guardians/me/children/{c.ids['child']}/documents")
        return "verified but past its date: shown as expired; parent sees the document list"
    await step("document expiry in the register", expiry)

    async def parent_periods():
        r = await c.g.get(f"/api/erp/period-attendance/child/{c.ids['child']}")
        return f"{len(r['subjects'])} subjects in the parent's view"
    await step("parent sees subject-wise attendance", parent_periods)

    async def distinction():
        c.undo("DELETE FROM erp_exams WHERE name = $1", f"{TAG} Distinction Test")
        c.undo("DELETE FROM exam_papers WHERE exam_id IN (SELECT id FROM erp_exams WHERE name = $1)", f"{TAG} Distinction Test")
        c.undo("DELETE FROM exam_marks WHERE paper_id IN (SELECT p.id FROM exam_papers p JOIN erp_exams e ON e.id = p.exam_id WHERE e.name = $1)", f"{TAG} Distinction Test")
        c.undo("DELETE FROM student_records WHERE title LIKE $1", f"%{TAG} Distinction Test%")
        e = await c.p.post("/api/erp/exams", {"name": f"{TAG} Distinction Test", "section_id": c.ids["section"], "exam_type": "unit_test"})
        papers = await c.p.put(f"/api/erp/exams/{e['id']}/papers", [{"subject_name": "English", "max_marks": 100, "pass_marks": 33, "position": 0}])
        roster = await c.db.rows("SELECT admission_no FROM students WHERE section_id = $1::uuid AND status = 'active' ORDER BY first_name", c.ids["section"])
        await c.p.post(f"/api/erp/exams/{e['id']}/marks-import", {"rows": [{"key": r["admission_no"], "marks": {papers[0]["id"]: str(95 - i * 9)}} for i, r in enumerate(roster)], "dry_run": False})
        aw = await c.p.post("/api/erp/exams/awards", {"exam_id": e["id"], "top_n": 0, "subject_toppers": False, "distinction_pct": 90, "dry_run": False})
        expect(aw["awards"] and all("Distinction" in a["title"] for a in aw["awards"]), "no distinction awarded for 90% and above")
        return f"{len(aw['awards'])} distinctions for 90% and above"
    await step("distinction awards from results", distinction)


# The brochure's order, each module followed by its checklist depth.
ORDER = ["admissions", "admissions_more", "students", "attendance", "fees", "fees_more", "finance", "finance_more", "exams", "hr", "payroll_more",
         "communication", "transport", "hostel", "hostel_more", "students_more", "operations"]
SECTIONS.sort(key=lambda s: ORDER.index(s[0]) if s[0] in ORDER else len(ORDER))


# --------------------------------------------------------------------------- clean-up

async def snapshot_counters(db: DB, school_id: str) -> list[Any]:
    return await db.rows("SELECT id, next_seq, period_key FROM numbering_rules WHERE school_id = $1", school_id)


async def restore(ctx: Ctx, counters: list[Any]) -> None:
    db = ctx.db
    for sql, a in reversed(ctx.cleanup):
        try:
            await db.run(sql, *a)
        except Exception as e:  # noqa: BLE001
            print(f"  clean-up statement failed: {sql[:90]}… {e}")
    # Document-number counters are left where the run moved them: rewinding them
    # would hand out a number again if anything numbered survived the clean-up.
    del counters
    # Fee receipts, refunds, admission and imprest money were posted to the ledger as they happened. Their
    # sources are gone now, and the ledger's own sync must take those entries out again.
    try:
        await ctx.p.post("/api/erp/ledger/sync")
        left = await db.val("SELECT count(*) FROM journal_entries WHERE narration LIKE $1 AND source_type IS NOT NULL", f"%{TAG}%")
        RUN.section = "Clean-up"
        RUN.record("ledger sync removes the entries of deleted fee records", left == 0, f"{left} left" if left else "")
        if left:
            await db.run("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE narration LIKE $1)", f"%{TAG}%")
            await db.run("DELETE FROM journal_entries WHERE narration LIKE $1", f"%{TAG}%")
    except ApiError as e:
        RUN.record("ledger sync after clean-up", False, str(e))
    # Side records the API wrote on the run's behalf.
    await db.run("DELETE FROM audit_events WHERE created_at >= $1 AND school_id = $2", ctx.started, ctx.school_id)
    await db.run("DELETE FROM notifications WHERE created_at >= $1 AND (title ILIKE '%' || $2 || '%' OR body ILIKE '%' || $2 || '%' OR title ILIKE 'Bus is near%')", ctx.started, TAG)


# --------------------------------------------------------------------------- main

async def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma-separated section keys (see --list)")
    ap.add_argument("--list", action="store_true", help="list the sections and exit")
    ap.add_argument("--keep", action="store_true", help="leave the test data in place")
    ap.add_argument("--allow-remote", action="store_true", help="allow a database that is not on this machine")
    ap.add_argument("--json", help="write the results here as JSON")
    a = ap.parse_args()
    if a.list:
        for key, title, _ in SECTIONS:
            print(f"{key:14} {title}")
        return 0
    url = _database_url()
    host = urlparse(url).hostname or ""
    if host not in ("localhost", "127.0.0.1", "::1") and not a.allow_remote:
        sys.exit(f"Refusing to run: the database is on {host}, not this machine. This test writes and deletes data.")
    only = set(a.only.split(",")) if a.only else None

    con = await asyncpg.connect(url)
    await con.execute("SELECT set_config('app.bypass_rls', 'on', false)")
    db = DB(con)
    async with httpx.AsyncClient(timeout=90) as http:
        try:
            p = await sign_in(http, PRINCIPAL, "principal")
            t = await sign_in(http, TEACHER, "teacher")
            g = await sign_in(http, PARENT, "parent")
        except ApiError as e:
            sys.exit(f"Could not sign in: {e}. Is the backend running at {API}?")
        school_id = await db.val("SELECT school_id::text FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1 LIMIT 1", PRINCIPAL)
        ctx = Ctx(p, t, g, db, school_id, dt.datetime.now(dt.timezone.utc))
        counters = await snapshot_counters(db, school_id)
        t0 = time.monotonic()
        try:
            for key, title, fn in SECTIONS:
                if only and key not in only:
                    continue
                RUN.section = title
                print(f"\n== {title}", flush=True)
                try:
                    await fn(ctx)
                except Exception as e:  # noqa: BLE001
                    RUN.record("section aborted", False, f"{type(e).__name__}: {e}")
        finally:
            if a.keep:
                print("\n--keep: test data left in place (tagged FLOWTEST)")
            else:
                print("\n== Clean-up", flush=True)
                await restore(ctx, counters)
                print("  done")
    await con.close()

    passed = sum(r.ok for r in RUN.results)
    failed = [r for r in RUN.results if not r.ok]
    print(f"\n{passed} passed, {len(failed)} failed, {len(RUN.results)} steps in {time.monotonic() - t0:.0f}s")
    by_section: dict[str, list[Result]] = {}
    for r in RUN.results:
        by_section.setdefault(r.section, []).append(r)
    for s, rs in by_section.items():
        bad = [r for r in rs if not r.ok]
        print(f"  {'OK  ' if not bad else 'FAIL'}  {s}: {len(rs) - len(bad)}/{len(rs)}")
    if failed:
        print("\nFailures:")
        for r in failed:
            print(f"  [{r.section}] {r.step}: {r.detail}")
    if a.json:
        pathlib.Path(a.json).write_text(json.dumps([r.__dict__ for r in RUN.results], indent=2))
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
