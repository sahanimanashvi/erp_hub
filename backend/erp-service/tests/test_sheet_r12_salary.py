"""Bug sheet round 12, payroll, the server side.

- Principal TEST 2 BUG-020: a salary run (and a payment) for the employees
  ticked on Create Employee Salary / Process Employee Salary: ``staff_ids``,
  topped up like the whole month.
- Principal TEST 3 BUG-100, the salary revision flow rebuilt:
  (a) no revision without a salary structure, said with where to go;
  (b) no revision from a later month, checked by the API, not only the screen;
  (c) the employee's pending payslips are regenerated inside the revision's own
      transaction (the screen used to do it after saving);
  (d) the latest revision can be undone while nothing at its pay is paid;
  (e) Assign Salary Structure changing an existing structure's pay is kept in
      the revision history (kind ``structure``, no arrears).
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
import types
import uuid
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from skolar_common.exceptions import ConflictError, ValidationError  # noqa: E402

from app.api.routes import hr, people, salary_revisions as sr  # noqa: E402
from app.schemas import PayrollRunCreate, PayslipPayIn  # noqa: E402

MIGRATION = _HERE.parents[1] / "alembic" / "versions" / "0088_salary_revision_undo.py"
PRINCIPAL = types.SimpleNamespace(school_id=str(uuid.uuid4()), user_id=str(uuid.uuid4()))
STRUCT = {"components": {"basic": 20000, "hra": 8000, "da": 2000, "otherAllowances": 0, "deductions": 0}, "basicSalary": 20000}


def _staff(payroll=None, status="active"):
    return types.SimpleNamespace(id=uuid.uuid4(), first_name="Asha", last_name="Rao", employee_no="EMP-1",
                                 status=status, profile={"payroll": dict(payroll or {})})


class _Res:
    def __init__(self, v):
        self.v = v

    def all(self):
        return list(self.v or [])

    def scalars(self):
        return iter(self.v or [])

    def first(self):
        return self.v

    def scalar(self):
        return self.v

    def scalar_one(self):
        return self.v

    def scalar_one_or_none(self):
        return self.v


class _Db:
    """Answers each SQL by the first pattern it contains; records everything."""

    def __init__(self, answers: list[tuple[str, object]]):
        self.answers, self.sql, self.params, self.flushed, self.committed = answers, [], [], 0, False

    async def execute(self, q, params=None, *_a, **_k):
        s = str(q)
        self.sql.append(s)
        self.params.append(params or {})
        for pat, v in self.answers:
            if pat in s:
                return _Res(v)
        return _Res(None)

    async def flush(self):
        self.flushed += 1

    async def commit(self):
        self.committed = True


@pytest.fixture
def calls(monkeypatch):
    """generate_payslips as Salary Revisions calls it, and audit, recorded."""
    seen = {"regen": [], "audit": []}

    async def gen(_db, _p, body):
        seen["regen"].append((body.month, body.staff_id, body.replace))

    async def audit(_db, **kw):
        seen["audit"].append(kw)

    monkeypatch.setattr(sr, "generate_payslips", gen)
    monkeypatch.setattr(sr, "record_audit", audit)
    monkeypatch.setattr(sr, "school_now", lambda: datetime(2026, 11, 30, 10, tzinfo=timezone.utc))
    return seen


# ------------------------------------------------------------------ BUG-020

def test_the_run_and_payment_take_a_list_of_employees():
    assert PayrollRunCreate(month="2026-11", staff_ids=["a"]).staff_ids == ["a"]
    assert PayslipPayIn(month="2026-11", staff_ids=["a", "b"]).staff_ids == ["a", "b"]
    gen = inspect.getsource(hr.generate_payslips)
    assert "q = q.where(Staff.id.in_(picked))" in gen and "existing_q.where(Payslip.staff_id.in_(picked))" in gen
    assert "already = len(staff) - len(remaining)" in gen  # topped up, like the whole month
    pay = inspect.getsource(hr.process_payment)
    assert "Payslip.staff_id.in_(_ids(body.staff_ids))" in pay


def test_bad_ids_are_refused_before_anything_runs():
    with pytest.raises(ValidationError):
        hr._ids(["not-an-id"])
    a = str(uuid.uuid4())
    assert hr._ids([a, a]) == [uuid.UUID(a)]


def test_ticked_employees_who_all_have_a_salary_is_a_conflict():
    s1, s2 = _staff(STRUCT), _staff(STRUCT)
    slips = [types.SimpleNamespace(staff_id=s1.id, status="pending"), types.SimpleNamespace(staff_id=s2.id, status="pending")]
    db = _Db([("FROM staff", [s1, s2]), ("FROM payslips", slips)])
    body = PayrollRunCreate(month="2026-11", staff_ids=[str(s1.id), str(s2.id)])
    with pytest.raises(ConflictError, match="all 2 selected employee"):
        asyncio.run(hr.generate_payslips(db, PRINCIPAL, body))
    assert " IN " in db.sql[0].upper() and not db.committed


def test_run_payroll_commits_what_generate_payslips_writes(monkeypatch):
    out = types.SimpleNamespace(month="2026-11")

    async def gen(_db, _p, _b):
        return out

    monkeypatch.setattr(hr, "generate_payslips", gen)
    db = _Db([])
    assert asyncio.run(hr.run_payroll(PayrollRunCreate(month="2026-11"), PRINCIPAL, db)) is out and db.committed
    assert "await db.commit()" not in inspect.getsource(hr.generate_payslips)


# ------------------------------------------------------------------ BUG-100 (a) (b)

def test_no_structure_and_later_month_are_refused_by_the_api(calls):
    db = _Db([])
    with pytest.raises(ValidationError, match="Assign Salary Structure"):
        asyncio.run(sr._apply(db, PRINCIPAL, _staff({"basicSalary": 20000}), "revision", date(2026, 11, 1), {"basic": 25000}, None, None, None))
    with pytest.raises(ValidationError, match="later month"):
        asyncio.run(sr._apply(db, PRINCIPAL, _staff(STRUCT), "revision", date(2026, 12, 1), {"basic": 25000}, None, None, None))
    assert db.sql == []  # refused before anything is written


def test_the_problems_read_plainly():
    assert sr.future_problem(date(2026, 11, 30), date(2026, 11, 3)) is None
    assert "Dec 2026" in sr.future_problem(date(2026, 12, 1), date(2026, 11, 3))
    assert sr.has_structure({"payroll": STRUCT}) and not sr.has_structure({"payroll": {"basicSalary": 1}}) and not sr.has_structure(None)
    preview = inspect.getsource(sr.preview_revision)
    assert "no_structure_problem(s)" in preview and "future_problem(body.effective_from" in preview


def test_increments_refuse_a_later_month_and_skip_no_structure(calls):
    body = sr.IncrementIn(month="2026-12", staff_ids=[str(uuid.uuid4())])
    with pytest.raises(ValidationError, match="later month"):
        asyncio.run(sr.apply_increments(body, PRINCIPAL, _Db([])))
    src = inspect.getsource(sr.apply_increments)
    assert '"why": "no salary structure"' in src
    assert "undone_at IS NULL" in inspect.getsource(sr.increments_due)  # an undone increment can be given again


# ------------------------------------------------------------------ BUG-100 (c)

def test_saving_regenerates_pending_payslips_in_the_same_transaction(calls):
    s = _staff(STRUCT)
    db = _Db([("INSERT INTO salary_revisions", "rev-1"), ("status <> 'paid'", [types.SimpleNamespace(month="2026-11")]),
              ("SELECT arrears_paid_in", None), ("FROM payslips", [])])
    out = asyncio.run(sr._apply(db, PRINCIPAL, s, "increment", date(2026, 11, 1), {"basic": 22000}, None, None, None))
    assert calls["regen"] == [("2026-11", str(s.id), True)]
    assert out["regenerated"] == ["2026-11"] and out["pending_months"] == ["2026-11"]
    assert s.profile["payroll"]["components"]["basic"] == 22000 and not db.committed
    ins = next(p for q, p in zip(db.sql, db.params) if "INSERT INTO salary_revisions" in q)
    assert '"basicSalary": 20000' in ins["prev"]  # what Undo puts back


def test_an_inactive_employee_is_revised_without_regenerating(calls):
    s = _staff(STRUCT, status="inactive")
    assert asyncio.run(sr._regenerate(None, PRINCIPAL, s, ["2026-11"])) == [] and calls["regen"] == []


def test_basic_zero_is_refused(calls):
    with pytest.raises(ValidationError, match="Basic"):
        asyncio.run(sr._apply(_Db([]), PRINCIPAL, _staff(STRUCT), "revision", date(2026, 11, 1), {"basic": 0}, None, None, None))


# ------------------------------------------------------------------ BUG-100 (d)

def test_undo_problems():
    assert sr.undo_problem("increment", False, False, False) is None
    assert sr.undo_problem("increment", True, False, False) == "Already undone."
    assert "latest" in sr.undo_problem("increment", False, True, False)
    assert "already been paid" in sr.undo_problem("increment", False, False, True)
    assert "Assign Salary Structure" in sr.undo_problem("structure", False, False, False)


def _rev(**kw):
    base = dict(id=str(uuid.uuid4()), staff_id=None, kind="increment", effective_from=date(2026, 10, 1),
                old_components={"basic": 20000, "hra": 8000, "da": 2000, "otherAllowances": 0, "deductions": 0},
                new_components={"basic": 22000, "hra": 8000, "da": 2000, "otherAllowances": 0, "deductions": 0},
                previous_pay={"basicSalary": 20000, "pay_scale_id": None, "revised_on": None},
                arrears_paid_in="2026-11", undone_at=None, later=False, paid_at_new=False)
    base.update(kw)
    return types.SimpleNamespace(**base)


def test_undo_restores_the_pay_and_regenerates_pending_slips(calls):
    s = _staff({**STRUCT, "components": {**STRUCT["components"], "basic": 22000}, "basicSalary": 22000,
                "pay_scale_id": "scale-1", "revised_on": "2026-10-01"})
    r = _rev(staff_id=str(s.id))
    db = _Db([("FOR UPDATE", r), ("FROM staff", s), ("status <> 'paid' ORDER BY month", [types.SimpleNamespace(month="2026-12")]),
              ("AND month = :m AND status <> 'paid'", (1,))])
    out = asyncio.run(sr.undo_revision(r.id, PRINCIPAL, db))
    pay = s.profile["payroll"]
    assert pay["components"]["basic"] == 20000 and pay["basicSalary"] == 20000
    assert "pay_scale_id" not in pay and "revised_on" not in pay
    upd = next(q for q in db.sql if q.startswith("UPDATE salary_revisions"))
    assert "undone_at = now()" in upd and "arrears_paid_in = NULL" in upd
    # Its arrears went onto November's pending slip, so that one is made again too.
    assert [m for m, *_ in calls["regen"]] == ["2026-11", "2026-12"] and out["regenerated"] == ["2026-11", "2026-12"]
    assert calls["audit"][0]["action"] == "salary.undo" and not db.committed


@pytest.mark.parametrize("kw", [{"paid_at_new": True}, {"later": True}, {"undone_at": datetime.now(timezone.utc)}, {"kind": "structure"}])
def test_undo_is_refused_once_paid_or_not_the_latest(calls, kw):
    r = _rev(staff_id=str(uuid.uuid4()), **kw)
    db = _Db([("FOR UPDATE", r)])
    with pytest.raises(ConflictError):
        asyncio.run(sr.undo_revision(r.id, PRINCIPAL, db))
    assert not any(q.startswith("UPDATE") for q in db.sql) and calls["regen"] == []


def test_history_and_undo_share_one_rule_and_undone_arrears_are_not_paid():
    lst, undo = inspect.getsource(sr.list_revisions), inspect.getsource(sr.undo_revision)
    for frag in ("{_LATER}", "{_PAID_AT_NEW}"):
        assert frag in lst and frag in undo
    assert "p.status = 'paid'" in sr._PAID_AT_NEW and "p.month = r.arrears_paid_in" in sr._PAID_AT_NEW
    assert '"can_undo": problem is None' in lst
    src = inspect.getsource(hr)
    assert "WHERE arrears_total <> 0 AND undone_at IS NULL AND (arrears_paid_in IS NULL" in src  # _pending_arrears
    assert "WHERE arrears_total <> 0 AND undone_at IS NULL \"" in src  # the run's arrears_paid_in update


def test_the_migration_is_additive():
    m = MIGRATION.read_text()
    assert 'revision = "0088_salary_revision_undo"' in m and 'down_revision = "0087_migration_batch_file"' in m
    assert len("0088_salary_revision_undo") <= 32
    for col in ("undone_at timestamptz", "undone_by uuid", "previous_pay jsonb"):
        assert f"ADD COLUMN IF NOT EXISTS {col}" in m
    assert "'structure'" in m


# ------------------------------------------------------------------ BUG-100 (e)

def test_a_changed_structure_is_kept_in_history(calls):
    before = {"payroll": dict(STRUCT)}
    s = _staff({**STRUCT, "components": {**STRUCT["components"], "basic": 25000}, "template": "TGT", "effectiveFrom": "2026-11", "remarks": "Grade"})
    db = _Db([("INSERT INTO salary_revisions", "rev-9")])
    assert asyncio.run(sr.record_structure_change(db, PRINCIPAL, s, before)) == "rev-9"
    sql, p = db.sql[0], db.params[0]
    assert "'structure'" in sql and "arrears" not in sql
    assert p["e"] == date(2026, 11, 1) and p["r"] == "Salary structure assigned: TGT (Grade)"
    assert '"basic": 20000' in p["o"] and '"basic": 25000' in p["n"]


def test_a_first_structure_or_an_unchanged_one_writes_nothing(calls):
    db = _Db([])
    s = _staff(STRUCT)
    assert asyncio.run(sr.record_structure_change(db, PRINCIPAL, s, {"payroll": {"basicSalary": 20000}})) is None
    assert asyncio.run(sr.record_structure_change(db, PRINCIPAL, s, {"payroll": dict(STRUCT)})) is None
    assert db.sql == []


def test_staff_update_records_it_after_the_merge():
    src = inspect.getsource(people.update_staff)
    assert "before_profile = dict(row.profile or {})" in src
    assert src.index("before_profile = dict(row.profile or {})") < src.index("_apply_update(row, body)")
    assert src.index("_apply_update(row, body)") < src.index("await record_structure_change(db, principal, row, before_profile)")
