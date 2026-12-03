"""Principal BUG-32 and BUG-35 (round 2): Employee Payroll Details.

Round 1 starred UAN / ESIC only when PF / ESI was switched on for the whole school
in Payroll Rules, which is off by default. So on the tester's school the PF and
ESI ticks showed ticked, UAN and ESIC had no star, and a save without them went
through. Now each tick shows whether the scheme applies to this employee (never
set, it follows the school's switch), the number it is filed under carries a red
star exactly while it is ticked, and a starred box is never saved empty. The API
holds the same rule (payroll_files.applies, test_sheet_r2_payroll_details.py).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "employee-salary" / "payroll-details" / "page.tsx").read_text(encoding="utf-8")
PROBLEM = PAGE[PAGE.index("function problem()"):PAGE.index("const save = useMutation")]


def test_the_tick_follows_the_employee_then_the_school() -> None:
    # Round 6 replaced "never set follows the school" with "never set applies"
    # (test_sheet_r6_hr.py): the school's switch is off by default, so the form
    # opened with no star, which is what the tester failed.
    assert "function appliesTo(" in PAGE
    assert "return st[k] !== false;" in PAGE
    assert "checked={appliesTo(draft.statutory, k)}" in PAGE
    # Round 1's school-only rule is gone.
    assert "!!rules.pf?.enabled && draft.statutory.pf !== false" not in PAGE


def test_uan_and_esic_carry_a_red_star_while_their_scheme_is_ticked() -> None:
    assert 'const needUan = appliesTo(draft.statutory, "pf");' in PAGE
    assert 'const needEsic = appliesTo(draft.statutory, "esi");' in PAGE
    assert '<ReqField label="UAN (12 digits)" required={needUan}' in PAGE
    assert '<ReqField label="ESIC IP number" required={needEsic}' in PAGE
    assert '{required && <span className="text-rose-600" aria-hidden="true"> *</span>}' in PAGE
    # Unticked, the box still says when it becomes required ("Required when PF
    # applies" is the UAN's own wording since sheet round 10, BUG-21).
    assert "Required when PF applies. Not needed while PF is unticked below." in PAGE
    assert "Required once ESI is ticked below." in PAGE


def test_a_starred_box_is_never_saved_empty() -> None:
    assert 'if (needUan && !s.uan) return "PF applies to this employee' in PROBLEM
    assert 'if (needEsic && !s.esic_no) return "ESI applies to this employee' in PROBLEM
    # ...and the empty box is outlined after the refused Save.
    assert "miss(needUan, draft.statutory.uan)" in PAGE and "miss(needEsic, draft.statutory.esic_no)" in PAGE
    assert "setTried(true);" in PAGE


def test_the_api_requires_the_number_for_an_employee_ticked_while_the_school_is_off() -> None:
    api = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "payroll_files.py").read_text(encoding="utf-8")
    assert 'applies(st, "pf") and not st.get("uan")' in api
    assert 'applies(st, "esi") and not st.get("esic_no")' in api
