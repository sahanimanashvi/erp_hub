"""QA fixtures for Employee Leave and Employee Salary (group I,
TC-LVE-001/002/003/006/007/011/012 and TC-SAL-001..010/013).

Everything is prefixed ``QA-`` and looked up before insert, so re-running adds
nothing and overwrites nothing the school entered itself.

Three employees nobody else's cases touch, so leave can be refused, salary can
be generated twice and a payslip can be deleted without disturbing Green
Valley's own 79 staff:

* ``QA-LS-001  QA-Anita Salaria``  — carries a full salary structure on
  ``profile.payroll``, which is what makes the payslip arithmetic checkable by
  hand:  basic 40000 + HRA 16000 + DA 8000 + other 4000 = gross 68000,
  deductions 6800, **net 61200**.  Assign Salary Structure writes exactly this
  shape, and ``hr.py::_pay_components`` reads it.
* ``QA-LS-002  QA-Ravi Wagepayer`` — basic 25000 and no components, so the flat
  40 % allowance / 12 % deduction fallback applies: net 25000 + 10000 − 3000 =
  **32000**.
* ``QA-LS-003  QA-Meena Leaveworth`` — no payroll at all; she is the leave
  subject.  Two days of ``QA Test Leave`` are assigned to her (a two-day
  allotment is what makes "apply for three days" a one-step over-balance test),
  and one pending three-day casual request exists to be deleted.

Also seeds:

* a ``QA Test Leave`` leave type in the ``leave_types`` school setting (merged
  into whatever the school already has — the existing types are left alone),
* the matching per-employee allocation in ``leave_allotments``,
* a pending staff loan to reject (TC-SAL-013),
* one earning and one deduction salary head plus a structure template in
  ``module_records`` (``hr-salary-head`` / ``hr-salary-structure``), the stores
  the Manage Salary Head and Salary Structure screens read.
"""
from __future__ import annotations

import json

import psycopg

# ------------------------------------------------------------------ staff ----
# profile.payroll.components is the shape Assign Salary Structure writes and
# hr.py::_pay_components reads; basicSalary is the legacy flat field.
STAFF = [
    {
        "employee_no": "QA-LS-001",
        "first_name": "QA-Anita",
        "last_name": "Salaria",
        "email": "qa.anita.salaria@example.com",
        "phone": "9810000901",
        "designation": "Senior Teacher",
        "profile": {
            "qa": True,
            "payroll": {
                "basicSalary": 40000,
                "allowances": 28000,
                "deductions": 6800,
                "components": {"basic": 40000, "hra": 16000, "da": 8000,
                               "otherAllowances": 4000, "deductions": 6800},
                "template": "QA-Senior Teacher Structure",
                "effectiveFrom": "2026-04",
                "remarks": "QA seed — structure used by the payslip arithmetic case",
            },
        },
    },
    {
        "employee_no": "QA-LS-002",
        "first_name": "QA-Ravi",
        "last_name": "Wagepayer",
        "email": "qa.ravi.wagepayer@example.com",
        "phone": "9810000902",
        "designation": "Lab Assistant",
        # No components — exercises the flat 40 % / 12 % fallback.
        "profile": {"qa": True, "payroll": {"basicSalary": 25000}},
    },
    {
        "employee_no": "QA-LS-003",
        "first_name": "QA-Meena",
        "last_name": "Leaveworth",
        "email": "qa.meena.leaveworth@example.com",
        "phone": "9810000903",
        "designation": "Librarian",
        "profile": {"qa": True},
    },
]

# ------------------------------------------------------------- leave type ----
# Two days a year, deliberately small: a three-day request is over balance.
QA_LEAVE_TYPE = {
    "code": "qa_test",
    "name": "QA Test Leave",
    "validity": "Yearly",
    "paid": True,
    "default_days": 2,
    "enabled": True,
}
# leave_allotments is keyed by staff id → {leave type NAME: days}.
QA_ALLOTMENT = {"QA Test Leave": 2, "Casual Leave": 6, "Sick Leave": 6}

# A pending request on QA-Meena, there to be deleted (TC-LVE-011).
QA_LEAVE_REQUEST = {
    "leave_type": "casual",
    "from_date": "2026-11-02",
    "to_date": "2026-11-04",
    "days": 3,
    "reason": "QA seed — pending request for the delete case",
    "status": "pending",
}

# ------------------------------------------------------------------ loans ----
QA_LOAN = {
    "amount": 30000,
    "reason": "QA seed — pending loan for the reject case",
    "installments": 10,
    "monthly_emi": 3000,
    "status": "pending",
    "requested_at": "2026-09-01",
}

# ------------------------------------------------------------ salary heads ----
SALARY_HEADS = [
    {"name": "QA-Basic Pay", "type": "Earning", "code": "QA-001",
     "date": "01 Apr, 2026", "enabled": True},
    {"name": "QA-House Rent Allowance", "type": "Earning", "code": "QA-002",
     "date": "01 Apr, 2026", "enabled": True},
    {"name": "QA-Provident Fund", "type": "Deduction", "code": "QA-003",
     "date": "01 Apr, 2026", "enabled": True},
]
# Gross 40000 + 16000 = 56000, deductions 6800 (12 % of basic), net 49200 — the
# figures the Salary Structure screen recomputes from the amounts below.
SALARY_STRUCTURE = {
    "name": "QA-Senior Teacher Structure",
    "heads": ["QA-Basic Pay [QA-001] (Earning)",
              "QA-House Rent Allowance [QA-002] (Earning)",
              "QA-Provident Fund [QA-003] (Deduction)"],
    "amounts": {"QA-Basic Pay [QA-001] (Earning)": {"mode": "amount", "value": 40000},
                "QA-House Rent Allowance [QA-002] (Earning)": {"mode": "percent", "value": 40},
                "QA-Provident Fund [QA-003] (Deduction)": {"mode": "percent", "value": 17}},
    "date": "01 Apr, 2026",
    "enabled": True,
}


def _record(cur, school_id: str, module: str, key_field: str, data: dict) -> None:
    """Insert one module record unless a row of that module already carries the
    same value in ``key_field`` (so re-running never duplicates)."""
    cur.execute(
        "SELECT id FROM module_records WHERE school_id = %s AND module = %s AND data->>%s = %s",
        (school_id, module, key_field, str(data[key_field])),
    )
    if cur.fetchone():
        return
    cur.execute(
        "INSERT INTO module_records (school_id, module, data) VALUES (%s, %s, %s::jsonb)",
        (school_id, module, json.dumps(data)),
    )


def _staff(cur, school_id: str, row: dict) -> str:
    """Upsert one QA employee by employee_no and return its id.

    The payroll profile IS refreshed on a re-run: the arithmetic cases quote
    these exact numbers, and a previous run of Assign Salary Structure may have
    changed them.
    """
    cur.execute(
        "SELECT id FROM staff WHERE school_id = %s AND employee_no = %s",
        (school_id, row["employee_no"]),
    )
    hit = cur.fetchone()
    if hit:
        cur.execute("UPDATE staff SET profile = %s::jsonb WHERE id = %s",
                    (json.dumps(row["profile"]), hit[0]))
        return str(hit[0])
    cur.execute(
        "INSERT INTO staff (school_id, employee_no, first_name, last_name, email, phone,"
        " designation, status, profile)"
        " VALUES (%s, %s, %s, %s, %s, %s, %s, 'active', %s::jsonb) RETURNING id",
        (school_id, row["employee_no"], row["first_name"], row["last_name"], row["email"],
         row["phone"], row["designation"], json.dumps(row["profile"])),
    )
    return str(cur.fetchone()[0])


def _setting(cur, school_id: str, key: str) -> dict:
    cur.execute("SELECT value FROM school_settings WHERE school_id = %s AND key = %s",
                (school_id, key))
    hit = cur.fetchone()
    return (hit[0] if hit and isinstance(hit[0], dict) else {}) or {}


def _put_setting(cur, school_id: str, key: str, value: dict) -> None:
    cur.execute("SELECT id FROM school_settings WHERE school_id = %s AND key = %s",
                (school_id, key))
    hit = cur.fetchone()
    if hit:
        cur.execute("UPDATE school_settings SET value = %s::jsonb WHERE id = %s",
                    (json.dumps(value), hit[0]))
    else:
        cur.execute(
            "INSERT INTO school_settings (school_id, key, value) VALUES (%s, %s, %s::jsonb)",
            (school_id, key, json.dumps(value)),
        )


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        ids = {row["employee_no"]: _staff(cur, school_id, row) for row in STAFF}
        meena = ids["QA-LS-003"]

        # Leave types — merge, never replace: other types are the school's own.
        types_doc = _setting(cur, school_id, "leave_types")
        types = list(types_doc.get("types") or [])
        if not any(t.get("code") == QA_LEAVE_TYPE["code"] for t in types):
            types.append(dict(QA_LEAVE_TYPE))
            _put_setting(cur, school_id, "leave_types", {**types_doc, "types": types})

        # Per-employee allocation for the QA staff only.
        allot_doc = _setting(cur, school_id, "leave_allotments")
        allot = dict(allot_doc.get("allotments") or {})
        changed = False
        for sid in ids.values():
            if sid not in allot:
                allot[sid] = dict(QA_ALLOTMENT)
                changed = True
        if changed:
            _put_setting(cur, school_id, "leave_allotments", {**allot_doc, "allotments": allot})

        # One pending leave request to delete.
        cur.execute(
            "SELECT id FROM leave_requests WHERE school_id = %s AND staff_id = %s AND reason = %s",
            (school_id, meena, QA_LEAVE_REQUEST["reason"]),
        )
        if not cur.fetchone():
            cur.execute(
                "INSERT INTO leave_requests (school_id, staff_id, leave_type, from_date, to_date,"
                " days, reason, status) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                (school_id, meena, QA_LEAVE_REQUEST["leave_type"], QA_LEAVE_REQUEST["from_date"],
                 QA_LEAVE_REQUEST["to_date"], QA_LEAVE_REQUEST["days"],
                 QA_LEAVE_REQUEST["reason"], QA_LEAVE_REQUEST["status"]),
            )

        # One pending loan to reject.
        cur.execute(
            "SELECT id FROM staff_loans WHERE school_id = %s AND reason = %s",
            (school_id, QA_LOAN["reason"]),
        )
        if not cur.fetchone():
            cur.execute(
                "INSERT INTO staff_loans (school_id, staff_id, amount, reason, installments,"
                " monthly_emi, status, requested_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                (school_id, ids["QA-LS-002"], QA_LOAN["amount"], QA_LOAN["reason"],
                 QA_LOAN["installments"], QA_LOAN["monthly_emi"], QA_LOAN["status"],
                 QA_LOAN["requested_at"]),
            )

        for head in SALARY_HEADS:
            _record(cur, school_id, "hr-salary-head", "name", head)
        _record(cur, school_id, "hr-salary-structure", "name", SALARY_STRUCTURE)
