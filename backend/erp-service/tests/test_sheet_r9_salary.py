"""Sheet round 9, HR & Payroll (salary rows), the server side.

- BUG-103/104: GET /hr/payroll/preview shows what Create Salary Payment's Submit
  would store, from the very function the payroll run uses (`_build_slips`), and
  which Payroll Rules are on. The sheet's own example: basic 15,000, structure
  deductions 5,000, PF and ESI on: 1,800 + 113, deductions 6,913, net 8,087.
- BUG-100: a salary revision pays arrears only for PAID months; a pending month
  is regenerated at the new pay instead, and counting it as arrears as well paid
  its difference twice.
- BUG-121/125/126: salary paid, salary loans and leaving the school reach the
  employee's bell, and never break what they report.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import date
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import staff_notices as sn  # noqa: E402
from app.api.routes import hr, loans, salary_revisions as sr, staff_moves  # noqa: E402

SRC = {m: Path(m.__file__).read_text() for m in (hr, loans, sr, staff_moves)}


def _staff(payroll: dict | None = None, **kw):
    return types.SimpleNamespace(id=kw.get("id", uuid.uuid4()), first_name=kw.get("first_name", "Asha"), last_name="Rao",
                                 employee_no="EMP-1", status="active", user_id=kw.get("user_id"),
                                 profile={"payroll": payroll or {}})


def _patch_inputs(monkeypatch, rules: dict, *, lop=0, arrears=None, loans_=None):
    async def setting(_db, _key):
        return rules

    async def pend(_db, ids, _m):
        return {str(i): arrears for i in ids} if arrears else {}

    async def emis(_db, ids, _m):
        return {str(i): loans_ for i in ids} if loans_ else {}

    async def lopd(_db, ids, _m):
        return {str(i): {"lop": lop} for i in ids}

    monkeypatch.setattr(hr, "_setting", setting)
    monkeypatch.setattr(hr, "_pending_arrears", pend)
    monkeypatch.setattr(hr, "_loan_emis", emis)
    monkeypatch.setattr(hr, "_lop_days", lopd)


SHEET = {"components": {"basic": 15000, "hra": 0, "da": 0, "otherAllowances": 0, "deductions": 5000}}
PF_ESI = {"pf": {"enabled": True}, "esi": {"enabled": True}}


# --------------------------------------------------------------- BUG-103 / 104

def test_the_sheets_example_previews_as_the_run_would_store_it(monkeypatch):
    _patch_inputs(monkeypatch, PF_ESI)
    s = _staff(SHEET)
    slips, rules = asyncio.run(hr._build_slips(None, [s], "2026-11"))
    slip = slips[0]
    assert (slip["gross"], slip["deductions"], slip["net"]) == (15000, 6913, 8087)
    p = hr.preview_breakdown(s, slip, hr.statutory_on(rules))
    assert (p["gross"], p["deductions"], p["net"]) == (15000, 6913, 8087)
    ded = {x["code"]: x["amount"] for x in p["lines"] if x["kind"] == "deduction"}
    assert ded == {"pf": 1800, "esi": 113, "other_deductions": 5000}
    assert hr.rules_active(rules) == ["EPF", "ESI"]


def test_loss_of_pay_is_shown_with_what_it_cost(monkeypatch):
    _patch_inputs(monkeypatch, {"lop": {"enabled": True}, "days_basis": "fixed30"}, lop=3)
    s = _staff(SHEET)
    slips, rules = asyncio.run(hr._build_slips(None, [s], "2026-11"))
    p = hr.preview_breakdown(s, slips[0], hr.statutory_on(rules))
    assert p["lop_days"] == 3 and p["gross"] == 13500 and p["lop_amount"] == 1500
    assert p["net"] == 13500 - 5000


def test_without_rules_the_preview_is_the_old_arithmetic_with_loans(monkeypatch):
    loan = [{"code": "loan", "loan_id": "L1", "kind": "deduction", "amount": 1000, "label": "Loan instalment"}]
    _patch_inputs(monkeypatch, {}, loans_=loan)
    s = _staff({"components": {"basic": 20000, "hra": 8000, "da": 2000, "otherAllowances": 0, "deductions": 2400}})
    slips, rules = asyncio.run(hr._build_slips(None, [s], "2026-11"))
    p = hr.preview_breakdown(s, slips[0], hr.statutory_on(rules))
    assert (p["gross"], p["deductions"], p["net"]) == (30000, 3400, 26600)
    earn = {x["code"]: x["amount"] for x in p["lines"] if x["kind"] == "earning"}
    assert earn == {"basic": 20000, "hra": 8000, "da": 2000}
    ded = [(x["code"], x["amount"]) for x in p["lines"] if x["kind"] == "deduction"]
    assert ded == [("other_deductions", 2400), ("loan", 1000)]
    assert hr.rules_active(rules) == []


def test_an_employee_with_no_structure_is_shown_the_flat_rates(monkeypatch):
    _patch_inputs(monkeypatch, {})
    s = _staff({"basicSalary": 10000})
    slips, _ = asyncio.run(hr._build_slips(None, [s], "2026-11"))
    p = hr.preview_breakdown(s, slips[0], False)
    assert (p["gross"], p["deductions"], p["net"]) == (14000, 1200, 12800)
    assert sum(x["amount"] for x in p["lines"] if x["kind"] == "earning") == p["gross"]
    assert sum(x["amount"] for x in p["lines"] if x["kind"] == "deduction") == p["deductions"]


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return iter(self._rows)


class _SeqDb:
    """Answers each execute() with the next list of rows."""

    def __init__(self, *answers):
        self.answers, self.queries = list(answers), []

    async def execute(self, q, *_a, **_k):
        self.queries.append(str(q))
        return _Rows(self.answers.pop(0) if self.answers else [])


def test_the_preview_endpoint_writes_nothing_and_says_what_exists(monkeypatch):
    _patch_inputs(monkeypatch, PF_ESI)
    s = _staff(SHEET)
    existing = types.SimpleNamespace(staff_id=s.id, status="pending", net=9000)
    db = _SeqDb([s], [existing])
    out = asyncio.run(hr.preview_payroll(month="2026-11", staff_id=str(s.id), _=None, db=db))
    assert out["rules_active"] == ["EPF", "ESI"] and out["totals"]["net"] == 8087
    assert out["employees"][0]["existing"] == {"status": "pending", "net": 9000.0}
    assert all(q.lstrip().upper().startswith("SELECT") for q in db.queries)


def test_the_run_and_the_preview_share_one_calculation():
    run = SRC[hr][SRC[hr].index("async def run_payroll("):SRC[hr].index("RULE_NAMES = ")]
    assert "await _build_slips(db, staff, month)" in run
    assert "compute(" not in run and "_pay_components(" not in run
    prev = SRC[hr][SRC[hr].index("async def preview_payroll("):]
    assert "await _build_slips(db, staff, month)" in prev


# --------------------------------------------------------------- BUG-100

class _TextDb:
    def __init__(self, rows=()):
        self.rows, self.sql = list(rows), []

    async def execute(self, q, *_a, **_k):
        self.sql.append(str(q))
        return types.SimpleNamespace(all=lambda: self.rows)


def test_arrears_count_only_paid_months():
    db = _TextDb([types.SimpleNamespace(month="2026-10", working_days=31, paid_days=31)])
    out = asyncio.run(sr._arrears(db, str(uuid.uuid4()), date(2026, 10, 1), {"basic": 20000}, {"basic": 22000}))
    assert "status = 'paid'" in db.sql[0]
    assert out == [{"month": "2026-10", "share": 1.0, "amount": 2000, "pf_wage": 2000}]


def test_pending_months_are_listed_for_regeneration():
    db = _TextDb([types.SimpleNamespace(month="2026-11")])
    assert asyncio.run(sr._pending_months(db, str(uuid.uuid4()), date(2026, 10, 15))) == ["2026-11"]
    assert "status <> 'paid'" in db.sql[0] and ":m" in db.sql[0]


def test_preview_and_save_both_report_pending_months():
    src = SRC[sr]
    # The save now regenerates them itself (Principal TEST 3 BUG-100) and says which.
    assert src.count('"pending_months": await _pending_months(') == 1
    assert "pending = await _pending_months(db, str(s.id), effective)" in src
    assert '"pending_months": pending, "regenerated": regenerated' in src


# --------------------------------------------------------------- BUG-121 / 125 / 126

def test_wording():
    assert sn.rupees(8087) == "Rs 8,087" and sn.rupees(1234567) == "Rs 12,34,567"
    title, body = sn.salary_paid_notice("2026-10", 27600)
    assert title == "Salary for October 2026 paid" and "Rs 27,600" in body
    t, b = sn.loan_notice("approved", 12000, 6, 2000)
    assert t == "Salary loan of Rs 12,000 approved" and "Rs 2,000 a month over 6 instalments" in b
    assert sn.loan_notice("applied", 5000, 1)[1].endswith("waiting for approval.")
    t, b = sn.exit_notice("recorded", "termination", date(2026, 12, 31))
    assert t == "Termination of employment" and "31 Dec 2026" in b
    assert sn.exit_notice("accepted", "resignation", None)[0] == "Your resignation has been accepted"


def test_salary_paid_reaches_each_employee_with_a_login(monkeypatch):
    sent = []

    async def logins(_db, ids):
        return {str(i): f"user-{i}" for i in ids if str(i) != "no-login"}

    async def notify_users(_db, **kw):
        sent.append(kw)
        return 1

    monkeypatch.setattr(sn, "staff_logins", logins)
    monkeypatch.setattr(sn, "notify_users", notify_users)
    slips = [types.SimpleNamespace(id="p1", staff_id="s1", school_id="sch", month="2026-10", net=27600),
             types.SimpleNamespace(id="p2", staff_id="no-login", school_id="sch", month="2026-10", net=1000)]
    assert asyncio.run(sn.notify_salary_paid(None, school_id="sch", slips=slips)) == 1
    assert sent[0]["user_ids"] == ["user-s1"] and sent[0]["kind"] == "salary" and sent[0]["reference_id"] == "p1"


def test_a_failed_login_lookup_never_stops_the_payment(monkeypatch):
    async def boom(_db, _ids):
        raise RuntimeError("db down")

    monkeypatch.setattr(sn, "staff_logins", boom)
    slip = types.SimpleNamespace(id="p1", staff_id="s1", school_id="sch", month="2026-10", net=1)
    assert asyncio.run(sn.notify_salary_paid(None, school_id="sch", slips=[slip])) == 0


def test_payment_routes_notify_before_committing():
    src = SRC[hr]
    pay = src[src.index("async def process_payment("):src.index("async def delete_payslip(")]
    assert pay.index("notify_salary_paid(") < pay.index("await db.commit()")
    one = src[src.index("async def mark_paid("):src.index("async def process_payment(")]
    assert "notify_salary_paid(db, school_id=row.school_id, slips=[row])" in one


class _LoanDb:
    def __init__(self, row):
        self.row, self.committed = row, False

    async def execute(self, *_a, **_k):
        return types.SimpleNamespace(scalar_one_or_none=lambda: self.row)

    async def commit(self):
        self.committed = True


@pytest.mark.parametrize("before,to,told", [("pending", "approved", True), ("pending", "rejected", True),
                                            ("approved", "approved", False), ("pending", None, False)])
def test_a_loan_decision_reaches_the_employee(monkeypatch, before, to, told):
    sent = []

    async def notify_staff(_db, **kw):
        sent.append(kw)
        return 1

    async def nobody(*_a, **_k):
        return None

    monkeypatch.setattr(loans, "notify_staff", notify_staff)
    # The approver has no staff record of their own here, and the audit trail
    # is not what this test is about (test_security_loan_and_leave_decisions).
    monkeypatch.setattr(loans, "resolve_my_staff", nobody)
    monkeypatch.setattr(loans, "record_audit", nobody)
    row = types.SimpleNamespace(id=uuid.uuid4(), staff_id=uuid.uuid4(), school_id=uuid.uuid4(), amount=12000, reason=None,
                                installments=6, monthly_emi=2000, status=before, requested_at=date(2026, 11, 1),
                                approved_at=None, approved_by=None, notes=None)
    body = types.SimpleNamespace(status=to, notes=None)
    principal = types.SimpleNamespace(user_id=uuid.uuid4(), role=None)
    asyncio.run(loans.update_loan(str(row.id), body, principal, _LoanDb(row)))
    assert bool(sent) is told
    if told:
        assert sent[0]["kind"] == "loan" and sent[0]["staff_id"] == row.staff_id


def test_my_loans_carry_what_is_left_to_repay():
    mine = SRC[loans][SRC[loans].index("async def my_loans("):]
    assert '"outstanding"' in mine and '"recovered"' in mine


def test_leaving_the_school_reaches_the_employee():
    src = SRC[staff_moves]
    for fn, event in (("async def create_exit(", '"recorded"'), ("async def update_exit(", "body.status"),
                      ("async def complete_exit(", '"completed"')):
        part = src[src.index(fn):]
        part = part[:part.index("\n@router") if "\n@router" in part else len(part)]
        assert f"exit_notice({event}" in part and "kind=KIND_EMPLOYMENT" in part, fn
    done = src[src.index("async def complete_exit("):]
    # Told before the login is suspended, so it is on their bell as they leave.
    assert done.index("exit_notice(") < done.index("UPDATE memberships SET status = 'suspended'")
