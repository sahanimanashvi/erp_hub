"""Principal BUG-219 to BUG-223, BUG-226, BUG-227, BUG-232, BUG-233, BUG-239,
BUG-240: the Fees, Admission, Attendance and Staff reports answer from the
school's own rows, each its own question, and nothing is invented."""

from __future__ import annotations

import pytest
from app.reports import engine
from app.reports.catalog import REPORTS, get_report

TODAY = "2026-11-16"
INVOICES = [
    {"id": "i1", "student_id": "s1", "student_name": "Akash", "title": "Tuition", "amount": 3000, "amount_paid": 1000,
     "discount": 0, "due_date": "2026-10-01", "issued_on": "2026-09-01", "status": "partial", "created_at": "2026-09-01"},
    {"id": "i2", "student_id": "s2", "student_name": "Bina", "title": "Tuition", "amount": 3000, "amount_paid": 3000,
     "discount": 300, "subtotal": 3300, "due_date": "2026-10-01", "issued_on": "2026-09-01", "status": "paid", "created_at": "2026-09-01"},
    {"id": "i3", "student_id": "s1", "student_name": "Akash", "title": "Bus", "amount": 500, "amount_paid": 0,
     "discount": 0, "due_date": "2099-01-01", "issued_on": "2026-11-01", "status": "pending", "created_at": "2026-11-01"},
    {"id": "i4", "student_id": "s2", "student_name": "Bina", "title": "Old", "amount": 999, "amount_paid": 0, "status": "cancelled", "created_at": "2026-01-01"},
]
RECEIPTS = [
    {"id": "p1", "student_id": "s1", "amount": 1000, "method": "upi", "created_at": "2026-10-05T10:00:00"},
    {"id": "p2", "student_id": "s2", "amount": 3000, "method": "cash", "created_at": "2026-10-05T11:00:00"},
]
STUDENTS = [{"id": "s1", "first_name": "Akash", "last_name": "Kumar", "admission_no": "A1", "section_id": "sec3a", "status": "active"},
            {"id": "s2", "first_name": "Bina", "last_name": None, "admission_no": "B1", "section_id": "sec4a", "status": "active"}]
CLASSES = [{"id": "c3", "name": "Class 3"}, {"id": "c4", "name": "Class 4"}]
SECTIONS = [{"id": "sec3a", "class_id": "c3", "name": "A", "capacity": 30}, {"id": "sec4a", "class_id": "c4", "name": "A", "capacity": 20}]
ADMISSIONS = [
    {"application_no": "AP1", "applicant_name": "Chand", "class_applied": "Class 3", "source": "Walk-in", "stage": "enrolled",
     "doc_status": "complete", "missing_docs": 0, "fee_status": "paid", "created_at": "2026-04-01T09:00:00"},
    {"application_no": "AP2", "applicant_name": "Dev", "class_applied": "Class 3", "source": "Website", "stage": "application",
     "doc_status": "pending", "missing_docs": 2, "fee_status": "pending", "created_at": "2026-05-01T09:00:00"},
    {"application_no": "AP3", "applicant_name": "Esha", "class_applied": "Class 4", "source": "Website", "stage": "enquiry",
     "doc_status": "pending", "missing_docs": 0, "fee_status": "pending", "created_at": "2026-06-01T09:00:00"},
]
ATTENDANCE = [
    {"person_id": "s1", "date": "2026-11-10", "status": "present", "section_id": "sec3a"},
    {"person_id": "s1", "date": "2026-11-11", "status": "late", "section_id": "sec3a"},
    {"person_id": "s2", "date": "2026-11-10", "status": "absent", "section_id": "sec4a"},
    {"person_id": "s2", "date": "2026-11-11", "status": "absent", "section_id": "sec4a"},
]
HOMEWORK = [
    {"id": "h1", "title": "Fractions", "section_id": "sec3a", "subject_id": "m", "teacher_id": "t1", "assigned_date": "2026-11-01",
     "due_date": "2026-11-05", "total_students": 30, "submissions_count": 20, "late_count": 3, "reviewed_count": 10, "status": "overdue"},
    {"id": "h2", "title": "Plants", "section_id": "sec4a", "subject_id": "s", "teacher_id": "t2", "assigned_date": "2026-11-10",
     "due_date": "2026-11-20", "total_students": 20, "submissions_count": 20, "late_count": 0, "reviewed_count": 20, "status": "completed"},
]
SUBJECTS = [{"id": "m", "name": "Maths"}, {"id": "s", "name": "Science"}]
OUTBOUND = [
    {"channel": "sms", "audience_type": "role", "audience_value": "parent", "audience_label": "All parents", "subject": "Fees",
     "recipient_count": 10, "delivered_count": 10, "provider_status": "partial", "provider_detail": "7 of 10 messages accepted.", "created_at": "2026-11-10T09:00:00"},
    {"channel": "app", "audience_type": "staff", "audience_value": None, "audience_label": "All staff", "subject": "Meeting",
     "recipient_count": 5, "delivered_count": 5, "provider_status": "sent", "provider_detail": "", "created_at": "2026-11-12T09:00:00"},
]
STAFF = [{"id": "t1", "first_name": "Divyansh", "last_name": "None", "designation": "Teacher", "employee_no": "EMP-1", "status": "active",
          "profile": {"department": "Science"}},
         {"id": "t2", "first_name": "Asha", "last_name": "Rao", "designation": " teacher ", "employee_no": "EMP-2", "status": "active"}]


class _S:
    erp_service_url = "http://erp"
    payment_service_url = "http://pay"
    lms_service_url = tenancy_service_url = comm_service_url = ai_service_url = "http://x"


@pytest.fixture(autouse=True)
def _stub(monkeypatch):
    async def fake_get(client, url, token, params=None):
        params = params or {}
        paged = {
            "/api/payments/invoices": INVOICES, "/api/payments/payments": RECEIPTS, "/api/payments/refunds": [],
            "/api/erp/students": STUDENTS, "/api/erp/classes": CLASSES, "/api/erp/sections": SECTIONS,
            "/api/erp/admissions": ADMISSIONS, "/api/erp/staff": STAFF,
            "/api/erp/homework": HOMEWORK, "/api/erp/subjects": SUBJECTS, "/api/comm/outbound": OUTBOUND,
        }
        if "/api/erp/homework/by-student/" in url:
            return [{"title": "Fractions", "subject": "Maths", "assigned_date": "2026-11-01", "submitted_at": "2026-11-06T09:00:00", "is_late": True},
                    {"title": "Poem", "subject": "English", "assigned_date": "2026-11-02", "submitted_at": None, "status": "overdue"}]
        for path, rows in paged.items():
            if url.endswith(path):
                return {"items": rows if params.get("offset", 0) == 0 else [], "meta": {"total": len(rows)}}
        if url.endswith("/api/erp/attendance/range"):
            return ATTENDANCE
        return {"items": [], "meta": {"total": 0}}

    from app.reports import admission_reports, attendance_reports, comm_reports, fee_reports, homework_reports
    for mod in (engine, fee_reports, admission_reports, attendance_reports, homework_reports, comm_reports):
        monkeypatch.setattr(mod, "_get", fake_get)

    async def counts(*_a, **_k):
        return {"students": 2, "staff": 2, "classes": 2, "courses": 0}

    monkeypatch.setattr(engine, "enrollment_counts", counts)

    async def count(client, base, path, token):
        return len(STAFF) if path.endswith("/staff") else 0

    monkeypatch.setattr(engine, "_count", count)


async def _run(key: str, filters: dict | None = None) -> dict:
    return await engine.generate(None, _S(), report=get_report(key), token="t", school_id="sch", filters=filters or {}, generated_by="p")


def _card(r: dict, label: str):
    return next(c["value"] for c in r["summary"] if c["label"] == label)


async def test_fee_collection_summary_is_from_invoices_and_overdue_is_past_due() -> None:
    r = await _run("fees.collection_summary")
    assert _card(r, "Total Billed") == "₹6,500" and _card(r, "Outstanding") == "₹2,500"
    assert _card(r, "Overdue") == "₹2,000"  # the bus fee is not due yet
    assert r["charts"][0]["colors"] == ["#16a34a", "#e11d48"]
    assert all(isinstance(row["billed"], float) for row in r["rows"])  # numbers, so a sheet can add them


async def test_each_fee_report_answers_its_own_question() -> None:
    due = await _run("fees.student_due")
    assert [x["student"] for x in due["rows"]] == ["Akash"] and due["rows"][0]["due"] == 2500.0
    cls = await _run("fees.class_due")
    assert cls["rows"][0]["class"] == "Class 3 A"
    mode = await _run("fees.payment_mode")
    assert {x["mode"] for x in mode["rows"]} == {"Upi", "Cash"}
    daily = await _run("fees.daily_collection")
    assert daily["rows"] == [{"period": "2026-10-05", "receipts": 2, "amount": 4000.0}]
    disc = await _run("fees.discount_waiver")
    assert disc["rows"][0]["discount"] == 300.0
    bodies = {k: await _run(k) for k in ("fees.collection_summary", "fees.student_due", "fees.class_due",
                                         "fees.daily_collection", "fees.monthly_collection", "fees.payment_mode")}
    assert len({repr(v["rows"]) for v in bodies.values()}) == len(bodies)


async def test_a_class_filter_narrows_the_fees() -> None:
    r = await _run("fees.student_due", {"class_id": "c4"})
    assert r["rows"] == []


async def test_admission_reports_are_the_pipeline() -> None:
    s = await _run("admission.enquiry_summary")
    assert _card(s, "Enquiries") == 3 and _card(s, "Enrolled") == 1
    seats = await _run("admission.seat_status")
    assert _card(seats, "Seats") == 50 and _card(seats, "Seats filled") == 2  # students on roll
    docs = await _run("admission.pending_documents")
    assert {x["name"] for x in docs["rows"]} == {"Dev", "Esha"}
    src = await _run("admission.source_wise")
    assert src["rows"][0]["source"] == "Website"
    assert (await _run("admission.enquiry_summary", {"class_id": "c4"}))["summary"][0]["value"] == 1


async def test_attendance_reports_are_the_register() -> None:
    cw = await _run("attendance.class_wise", {"date_from": "2026-11-01", "date_to": TODAY})
    by = {x["section"]: x["pct"] for x in cw["rows"]}
    assert by == {"Class 3 A": "100.0%", "Class 4 A": "0.0%"}  # late counts as attended
    dl = await _run("attendance.defaulter", {"date_from": "2026-11-01", "date_to": TODAY})
    assert [x["name"] for x in dl["rows"]] == ["Bina"]
    late = await _run("attendance.late_coming", {"date_from": "2026-11-01", "date_to": TODAY})
    assert late["rows"][0]["late"] == 1


async def test_staff_designations_are_counted_once_whatever_the_case() -> None:
    r = await _run("staff.department_wise")
    assert _card(r, "Designations") == 1
    assert {x["name"] for x in r["rows"]} == {"Divyansh", "Asha Rao"}  # "None" is not a surname
    assert any(x["department"] == "Science" for x in r["rows"])


async def test_no_staff_no_designations() -> None:
    r = await _run("staff.department_wise", {"designation": "dfz"})
    assert _card(r, "Total Staff") == 0 and _card(r, "Designations") == 0


async def test_homework_reports_read_the_erps_homework() -> None:
    """Principal BUG-272, BUG-274, BUG-275: each its own question, filters honoured."""
    a = await _run("homework.assigned")
    assert _card(a, "Homework set") == 2 and a["charts"][0]["points"]  # bars, not just labels
    assert not any("first 10" in str(c.get("note")) for c in a["summary"])
    sub = await _run("homework.submission")
    assert _card(sub, "Submitted") == 40 and _card(sub, "Pending") == 10
    pend = await _run("homework.class_pending")
    assert [r["section"] for r in pend["rows"]] == ["Class 3 A"]
    subj = await _run("homework.subject_wise")
    assert {r["subject"] for r in subj["rows"]} == {"Maths", "Science"}
    teach = await _run("homework.teacher_activity")
    assert {r["teacher"] for r in teach["rows"]} == {"Divyansh", "Asha Rao"}
    assert _card(await _run("homework.assigned", {"class_id": "c4"}), "Homework set") == 1
    assert _card(await _run("homework.assigned", {"teacher_id": "t1"}), "Homework set") == 1
    hist = await _run("homework.student_history", {"student_id": "s1"})
    assert _card(hist, "Submitted") == 1 and _card(hist, "Late") == 1 and _card(hist, "Not submitted") == 1
    assert (await _run("homework.student_history"))["rows"] == []


async def test_communication_reports_read_the_send_log() -> None:
    """Principal BUG-284: Notification Delivery, Failed Notifications and Parent Engagement are built."""
    d = await _run("comm.notification_delivery")
    assert _card(d, "Messages sent") == 2 and _card(d, "Recipients") == 15
    f = await _run("comm.failed_notifications")
    assert [r["subject"] for r in f["rows"]] == ["Fees"]
    p = await _run("comm.parent_engagement")
    assert _card(p, "Messages to parents") == 1 and _card(p, "Opened / replied") == "—"
    assert _card(await _run("comm.notification_delivery", {"channel": "sms"}), "Messages sent") == 2  # the stub ignores channel
    assert _card(await _run("comm.notification_delivery", {"status": "sent"}), "Messages sent") == 1


async def test_nothing_is_invented_anywhere() -> None:
    """No report says "representative": a report with no data source says it is
    not built, and is flagged not live in the catalog."""
    for rep in REPORTS:
        if rep.scope != "school":
            continue
        r = await _run(rep.key)
        notes = {str(c.get("note") or "") for c in r["summary"]}
        assert not any("representative" in n for n in notes), rep.key
        if not rep.live:
            assert r["live"] is False, rep.key
