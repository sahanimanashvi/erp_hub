"""SP-118: a cancelled invoice is not money the child owes.

The principal voided a Rs 900 transport invoice for QA Student One. The student's
Fees page did the right thing - "Total Fee" and "Outstanding" both fell by Rs 900
and the row's DUE became a dash - but the student's Dashboard did not: its Fee
Status still read Outstanding Rs 9,350 across 13 invoices, and the greeting
banner still said "Rs 9,350 in fees due".

So the same portal told the child two amounts owed, Rs 8,450 and Rs 9,350, the
Dashboard's larger by exactly the invoice the school had cancelled.

The two screens derive their figures separately in the browser, which is how
they drifted apart, so these tests pin the rule in both places. They read the
source: the defect was a missing filter, which is visible without a browser.
"""

from __future__ import annotations

import pathlib
import re

STUDENT = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(student)"
    / "student"
    / "(app)"
)

DASHBOARD = STUDENT / "dashboard" / "page.tsx"
FEES = STUDENT / "fees" / "page.tsx"


def _fee_block(path: pathlib.Path, opener: str) -> str:
    """The one useMemo that works out what is owed."""
    source = path.read_text()
    start = source.index(opener)
    return source[start : source.index("}, [", start)]


def test_the_dashboard_leaves_cancelled_invoices_out_of_the_sums() -> None:
    block = _fee_block(DASHBOARD, "const fees = useMemo")
    assert 'i.status !== "cancelled"' in block, (
        "the Dashboard's Fee Status counts cancelled invoices as money owed"
    )
    # Both sums must read the filtered list, not the raw one.
    reduces = re.findall(r"const (billed|paid) = (\w+)\.reduce", block)
    assert reduces, f"the Dashboard no longer sums invoices as expected: {block}"
    for name, source_list in reduces:
        assert source_list != "items", (
            f"the Dashboard's {name} still sums every invoice, cancelled ones included"
        )


def test_the_dashboard_counts_only_the_invoices_it_summed() -> None:
    """"Across N invoice(s)" has to mean the same N as the figures beside it."""
    source = DASHBOARD.read_text()
    assert "Across {fees.count} invoice(s)" in source, (
        "the invoice count is not taken from the filtered list"
    )
    assert "feesQ.data?.items.length" not in source


def test_the_fees_page_keeps_the_same_rule() -> None:
    """The screen that was already right must stay right, or they drift again."""
    block = _fee_block(FEES, "const totals = useMemo")
    assert 'i.status !== "cancelled"' in block
    assert "live.reduce" in block


def test_neither_screen_can_report_a_negative_amount_owed() -> None:
    """A refund must not turn into "the school owes the child"."""
    for path, opener in ((DASHBOARD, "const fees = useMemo"), (FEES, "const totals = useMemo")):
        block = _fee_block(path, opener)
        assert "Math.max(0," in block, f"{path.name} can show a negative outstanding"
