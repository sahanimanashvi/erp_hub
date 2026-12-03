"""Bug sheet round 9 (Principal Portal), HR & Payroll set-up: the server side.

BUG-84: a salary structure may not carry a manual PF / ESI / PT / TDS head while
the school's Payroll Rules calculate it (the run deducted it twice).
BUG-85: the preview Assign Salary Structure shows is the payroll run's own
arithmetic under the rules.
BUG-86: a pay scale can be deleted unless someone is on it or a revision names it.
BUG-87: a work allocation's deadline is not in the past.
"""

from __future__ import annotations

import os
import sys
from datetime import datetime
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.payroll_engine import (  # noqa: E402
    merged_rules, preview, rule_covered_heads, rules_on, statutory_code,
)
from app.record_rules import check, check_salary_structure, check_work_allocation  # noqa: E402

PF_ON = merged_rules({"pf": {"enabled": True}})
ALL_ON = merged_rules({"pf": {"enabled": True}, "esi": {"enabled": True}, "tds": {"enabled": True},
                       "pt": {"enabled": True, "slabs": [{"from": 10000, "to": None, "amount": 200}]}})
OFF = merged_rules(None)


# ---- which heads are statutory ------------------------------------------------
@pytest.mark.parametrize("label, code", [
    ("PROVIDENT FUND [003] (Deduction)", "pf"),
    ("EPF [PF01] (Deduction)", "pf"),
    ("ESIC [E1] (Deduction)", "esi"),
    ("Professional Tax [PT] (Deduction)", "pt"),
    ("TDS [T1] (Deduction)", "tds"),
    ("Income Tax [IT] (Deduction)", "tds"),
    ("Transport [TR] (Deduction)", None),
    ("Dept Fund [DF] (Deduction)", None),
    ("HRA [H] (Earning)", None),
])
def test_statutory_code_reads_the_name_and_code(label, code) -> None:
    assert statutory_code(label) == code


def test_only_deduction_heads_whose_rule_is_on_are_covered() -> None:
    heads = ["Basic [B] (Earning)", "Provident Fund [PF] (Deduction)", "ESI [E] (Deduction)", "Canteen [C] (Deduction)"]
    assert rule_covered_heads(heads, PF_ON) == [("Provident Fund [PF] (Deduction)", "pf")]
    assert rule_covered_heads(heads, OFF) == []
    assert {c for _, c in rule_covered_heads(heads, ALL_ON)} == {"pf", "esi"}
    # An earning named like a rule is not a deduction the rule duplicates.
    assert rule_covered_heads(["PF Allowance [PA] (Earning)"], PF_ON) == []


# ---- BUG-84: the structure is refused ----------------------------------------
def _structure(*heads: str) -> dict:
    return {"name": "Teacher", "heads": list(heads), "amounts": {}, "enabled": True}


def test_a_manual_pf_head_is_refused_while_the_pf_rule_is_on() -> None:
    with pytest.raises(AppError, match="Provident Fund .EPF. is calculated by Payroll Rules"):
        check_salary_structure(_structure("Basic [B] (Earning)", "Provident Fund [PF] (Deduction)"), PF_ON, creating=True)


def test_the_same_head_is_fine_with_the_rule_off() -> None:
    check_salary_structure(_structure("Basic [B] (Earning)", "Provident Fund [PF] (Deduction)"), OFF, creating=True)


def test_an_edit_that_leaves_the_heads_alone_is_not_refused() -> None:
    data = _structure("Basic [B] (Earning)", "Provident Fund [PF] (Deduction)")
    check_salary_structure(data, PF_ON, creating=False, changed={"name"})
    with pytest.raises(AppError):
        check_salary_structure(data, PF_ON, creating=False, changed={"heads"})


# ---- BUG-85: the preview is the run's arithmetic ------------------------------
COMPS = {"basic": 15000, "hra": 0, "da": 0, "otherAllowances": 0, "deductions": 500}


def test_preview_with_rules_off_is_gross_minus_the_structure() -> None:
    out = preview(COMPS, {}, OFF, month=11, days_in_month=30)
    assert out["gross"] == 15000 and out["deductions"] == 500 and out["net"] == 14500
    assert out["rules_on"] == []


def test_preview_applies_pf_and_esi() -> None:
    rules = merged_rules({"pf": {"enabled": True}, "esi": {"enabled": True}})
    out = preview(COMPS, {}, rules, month=11, days_in_month=30)
    by = {x["code"]: x["amount"] for x in out["lines"] if x["kind"] == "deduction"}
    assert by["pf"] == 1800          # 12 % of 15,000
    assert by["esi"] == 113          # 0.75 % of 15,000, rounded up
    assert by["other_deductions"] == 500
    assert out["net"] == 15000 - 1800 - 113 - 500
    assert out["rules_on"] == ["pf", "esi"]


def test_preview_honours_the_employees_own_switches() -> None:
    out = preview(COMPS, {"pf": False}, PF_ON, month=11, days_in_month=30)
    assert not [x for x in out["lines"] if x["code"] == "pf"]
    assert out["off_for_employee"] == ["pf"]


def test_preview_never_takes_loss_of_pay() -> None:
    rules = merged_rules({"lop": {"enabled": True}, "pf": {"enabled": True}})
    out = preview(COMPS, {}, rules, month=11, days_in_month=30)
    assert out["lop_days"] == 0 and out["basic"] == 15000
    assert rules_on(rules) == ["pf"]


# ---- BUG-86: deleting a pay scale ---------------------------------------------
def test_a_pay_scale_with_people_on_it_is_kept() -> None:
    from app.api.routes.salary_revisions import scale_delete_problem

    assert scale_delete_problem(0, 0) is None
    assert "2 employees are on this pay scale" in scale_delete_problem(2, 0)
    assert "1 employee is on" in scale_delete_problem(1, 3)
    assert "Salary revisions refer" in scale_delete_problem(0, 1)


# ---- BUG-87: work allocation deadline ------------------------------------------
NOW = datetime(2026, 11, 27, 10, 0)


def test_a_past_deadline_is_refused() -> None:
    with pytest.raises(AppError, match="deadline cannot be in the past"):
        check_work_allocation({"deadline": "2026-11-26"}, creating=True, now=NOW)


def test_today_or_later_or_none_is_fine() -> None:
    check_work_allocation({"deadline": "2026-11-27"}, creating=True, now=NOW)
    check_work_allocation({"deadline": "2027-01-10"}, creating=True, now=NOW)
    check_work_allocation({}, creating=True, now=NOW)


def test_an_old_allocation_is_edited_without_touching_its_deadline() -> None:
    check_work_allocation({"deadline": "2026-01-01", "status": "Completed"}, creating=False, now=NOW, changed={"status"})


def test_the_dispatcher_reaches_the_work_allocation_rule() -> None:
    with pytest.raises(AppError):
        check("work-allocation", {"staff": "A", "task": "B", "deadline": "2000-01-01"}, creating=True)
