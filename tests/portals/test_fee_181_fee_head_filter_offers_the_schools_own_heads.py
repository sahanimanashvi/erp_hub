"""FEE-181: the Fee Payment Type filter offers the heads the school actually has.

On Reports > Download Due Payment the tester found the "Fee Payment Type
Filter" dropdown held nothing but "All fee heads", although QA Test School has
Tuition, Annual, Bus and Exam invoices — so the report could not be filtered by
fee at all.

The list came from the `fee-items` catalogue and the match was
`invoice.fee_item_id`. Both are optional: `Invoice.fee_item_id` is nullable,
and a school that raises invoices without first building a catalogue has no fee
items at all. Its invoices still carry a `title`, which is the fee head a
principal reads on the invoice — and the head the case expects to pick
("Tuition Fee — Class 5") is one of those titles, not a catalogue name.

The options are now the catalogue's names AND the titles on the invoices, and a
chosen head matches either way, so a school that does keep a catalogue keeps
its existing behaviour (including two fee items sharing a title, which still
match by id).

Both due-payment reports had the identical dead control, so both read the same
helper now.
"""

from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
LIB = ROOT / "portals" / "principal" / "lib" / "report-data.ts"
PAGES = [
    ROOT / "app" / "(principal)" / "app" / "(app)" / "reports" / "due-payment" / "page.tsx",
    ROOT / "app" / "(principal)" / "app" / "(app)" / "reports" / "due-payment-detail" / "page.tsx",
]


def test_the_head_list_is_not_the_catalogue_alone():
    """The cause: a school with no fee items got an empty dropdown."""
    lib = LIB.read_text()
    heads = re.search(r"export function useFeeHeads\((.*?)\n\}", lib, re.S)
    assert heads is not None, "useFeeHeads is gone"
    body = heads.group(1)
    assert "for (const f of feeItems)" in body, "the catalogue is no longer offered"
    assert "for (const inv of invoices)" in body, (
        "the invoices' own titles are not offered, so a school without a catalogue "
        "still gets an empty dropdown"
    )


def test_a_chosen_head_matches_by_title_or_by_catalogue_id():
    """Both, so neither kind of school loses.

    Matching by title alone would change what a catalogue school gets when an
    invoice's title was edited away from its fee item's name; matching by id
    alone is the bug.
    """
    lib = LIB.read_text()
    matches = re.search(r"\(inv: Pick<Invoice, \"title\" \| \"fee_item_id\">, head: string\) => \{(.*?)\n    \},", lib, re.S)
    assert matches is not None, "the matcher is gone"
    body = matches.group(1)
    assert "inv.title === head" in body, "a head is not matched against the invoice title"
    assert "ids.has(inv.fee_item_id)" in body, "a head is no longer matched by catalogue id"
    assert "if (!head) return true" in body, (
        "an empty head must match everything, so callers can apply it unconditionally"
    )


def test_nothing_chosen_means_no_filtering():
    """"All fee heads" has to keep meaning all of them."""
    lib = LIB.read_text()
    assert "if (!head) return true;" in lib


def test_the_heads_are_offered_once_and_in_order():
    """A title shared by many invoices must not appear many times."""
    lib = LIB.read_text()
    heads = re.search(r"const names = useMemo\(\(\) => \{(.*?)\n  \}, ", LIB.read_text(), re.S)
    assert heads is not None
    body = heads.group(1)
    assert "new Set<string>()" in body, "the head list is not de-duplicated"
    assert "localeCompare" in body, "the head list is not sorted"
    assert "if (f.name)" in body and "if (inv.title)" in body, (
        "a blank name or title would be offered as an empty option"
    )


def test_both_due_payment_reports_use_it():
    """They had the same dead control, from the same two lines."""
    for page in PAGES:
        source = page.read_text()
        assert "useFeeHeads(base.feeItems, allInvoices)" in source, f"{page.parent.name} does not use the helper"
        assert "options={opts(feeHeads.names)}" in source, f"{page.parent.name} still builds its own option list"
        assert "feeHeads.matches(inv, feeType)" in source, f"{page.parent.name} still matches on its own"
        assert "base.feeItemByName.get(feeType)" not in source, (
            f"{page.parent.name} still resolves the head through the catalogue alone"
        )


def test_the_invoices_are_loaded_once_and_shared():
    """The dropdown needs them before Submit, and Submit needs them too.

    One query, so the page-walk happens once instead of per report run — and
    Submit still falls back to fetching if the query has not answered yet,
    rather than reporting on an empty list.
    """
    lib = LIB.read_text()
    assert "export function useAllInvoices()" in lib
    assert 'queryKey: ["rep-invoices"]' in lib
    for page in PAGES:
        source = page.read_text()
        assert "const { invoices: allInvoices } = useAllInvoices();" in source
        assert "allInvoices.length" in source, (
            f"{page.parent.name} does not fall back when the shared query is still loading"
        )


def test_the_window_still_keeps_an_undated_invoice():
    """The case's step 1 depends on it: an invoice with no due date always counts.

    It is the line right above the fee-head check, and an edit to one is how
    the other gets broken.
    """
    for page in PAGES:
        source = page.read_text()
        assert "if (inv.due_date && (inv.due_date < startDate || inv.due_date > endDate)) continue;" in source, (
            f"{page.parent.name} no longer keeps undated invoices in the window"
        )
