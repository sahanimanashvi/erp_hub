"""Principal bug sheet, round 2, BUG-241: "Opening Balance accepts negative
values with no minimum limit."

The first fix refused a negative only when Save was pressed (and in the API);
the box itself had min={0}, which stops the arrow keys but not typing or
pasting "-5000", so the field still "accepted" it. Both opening balance boxes
(Create Finance Account, and Chart of Accounts where the income and expense
heads' accounts are) now take their props from nonNegativeAmount: the minus,
plus and exponent keys do nothing and a pasted negative is not taken. The API
side is tests in erp-service (test_sheet_r2_241_opening_balance_never_negative.py).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
FIN = WEB / "app" / "(principal)" / "app" / "(app)" / "finance"
HELPER = (WEB / "portals" / "principal" / "lib" / "amount-input.ts").read_text(encoding="utf-8")


def test_the_helper_blocks_a_minus_sign() -> None:
    assert 'if (e.key === "-" || e.key === "+" || e.key === "e" || e.key === "E") e.preventDefault();' in HELPER
    assert 'if (v.trim().startsWith("-") || Number(v) < 0) return onRefuse?.(NEGATIVE_OPENING);' in HELPER
    assert "min: 0," in HELPER


def test_both_opening_balance_boxes_use_it() -> None:
    account = (FIN / "account" / "page.tsx").read_text(encoding="utf-8")
    assert "<input {...nonNegativeAmount(balance, setBalance, undefined, setBalanceNote)}" in account
    assert 'onChange={(e) => setBalance(e.target.value)} type="number"' not in account
    # The Save check stays as well.
    assert 'notify("Opening balance cannot be negative")' in account
    chart = (FIN / "chart-of-accounts" / "page.tsx").read_text(encoding="utf-8")
    assert "<input {...nonNegativeAmount(draft.opening, (v) => setDraft({ ...draft, opening: v }), undefined, setOpeningNote)}" in chart
    assert 'if (!Number.isFinite(n) || n < 0) throw new Error("The opening balance is an amount of 0 or more");' in chart
