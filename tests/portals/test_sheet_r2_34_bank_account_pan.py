"""Principal BUG-34 (round 2): Payroll Details' salary bank account and PAN.

Round 1 refused the same account number only at the same IFSC, so the same
account typed under another branch's IFSC saved for a second employee. Now one
account number is one employee's, whatever IFSC it is typed with (client and
API). The same IFSC with a different account number is a colleague at the same
branch: that is said under the IFSC, not refused. PAN: required while TDS is
ticked, its shape and a duplicate are said under the box as it is typed, and a
4th letter other than P (a company's, firm's or trust's PAN) is cautioned.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "employee-salary" / "payroll-details" / "page.tsx").read_text(encoding="utf-8")
PROBLEM = PAGE[PAGE.index("function problem()"):PAGE.index("const save = useMutation")]


def test_an_account_number_on_another_employee_is_refused_whatever_the_ifsc() -> None:
    assert "r.bank.account_no === b.account_no);" in PROBLEM
    assert "(r.bank.ifsc ?? \"\").toUpperCase() === b.ifsc);" not in PROBLEM
    assert "One account takes one employee's salary." in PROBLEM
    api = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "payroll_files.py").read_text(encoding="utf-8")
    assert 'str(obank.get("account_no") or "").strip() == str(acct).strip()' in api


def test_the_duplicate_account_is_said_under_the_box_while_typing() -> None:
    assert 'data-testid="account-note"' in PAGE
    assert "(q.data ?? []).find((r) => r.staff_id !== editing.staff_id && r.bank.account_no === acct)" in PAGE


def test_a_shared_branch_is_said_not_refused() -> None:
    assert "const sameBranch = useMemo(" in PAGE
    assert "That is fine; each needs their own account number." in PAGE


def test_pan_is_validated_as_it_is_typed() -> None:
    assert "function panNote(" in PAGE and 'data-testid="pan-note"' in PAGE
    assert 'if (pan[3] !== "P")' in PAGE
    assert "is already {twin.name}&apos;s. A PAN belongs to one person." in PAGE
    # Only letters and digits reach the box.
    assert '.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10)' in PAGE


def test_pan_is_required_for_every_employee() -> None:
    # Was "while TDS applies"; since sheet round 10 (BUG-21) every employee needs one.
    assert "const needPan = true;" in PAGE
    assert '<ReqField label="PAN" required={needPan}' in PAGE
    assert "if (needPan && !s.pan) return \"Enter the employee's PAN: it is required for every employee" in PROBLEM
