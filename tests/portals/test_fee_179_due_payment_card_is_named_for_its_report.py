"""FEE-179: the Download Due Payment card is named for the report it makes.

The page is "Download All Due Payment Excel". Everything on it is about money
still owed — the Only Due Payment radio, the Outstanding column, the
"Due payment Excel ready" toast, the `…-due-payments-…xlsx` file. The card
above the filters said **"Payment Receipt Preview/Excel"**, copied from the
receipt pages, so the one control a principal reads before pressing Submit
named a different report from everything around it.

Its sister page already had the right shape: Download Due Detail Payment Excel
carries "Due Payment Detail Preview/Excel".

These tests read the source, because the defect is one string, and they check
every report card in the folder rather than only the one that was reported —
a wrong title is a copy-paste, and copy-paste does not happen once.
"""

from __future__ import annotations

import pathlib
import re

REPORTS = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "reports"
)
DUE_PAYMENT = REPORTS / "due-payment" / "page.tsx"


def _titles(page: pathlib.Path) -> tuple[str, list[str]]:
    """A page's PageTitle and the titles of its FilterCards."""
    source = page.read_text()
    page_title = re.search(r'<PageTitle>\{"([^"]*)"\}</PageTitle>', source)
    cards = re.findall(r'<FilterCard title="([^"]*)"', source)
    return (page_title.group(1) if page_title else ""), cards


def test_the_due_payment_card_says_due_payment():
    """The failure as filed."""
    page_title, cards = _titles(DUE_PAYMENT)
    assert page_title == "Fee Defaulters"
    assert cards == ["Fee Defaulters Preview/Excel"], cards
    assert "Payment Receipt Preview/Excel" not in DUE_PAYMENT.read_text(), (
        "the receipt wording is back on the due-payment page"
    )


def test_no_report_card_names_a_receipt_on_a_due_payment_page():
    """And none names a due payment on a receipt page.

    The two families of report live side by side in this folder and read almost
    the same; "receipt" on a page about what is owed, or "due" on a page about
    what was paid, is the mistake this case caught.
    """
    wrong = []
    for page in sorted(REPORTS.glob("*/page.tsx")):
        page_title, cards = _titles(page)
        if not page_title:
            continue
        about_due = "due" in page_title.lower()
        for card in cards:
            lower = card.lower()
            if about_due and "receipt" in lower and "due" not in lower:
                wrong.append(f"{page.parent.name}: {page_title!r} has card {card!r}")
            if not about_due and "due" in lower and "receipt" not in lower:
                wrong.append(f"{page.parent.name}: {page_title!r} has card {card!r}")
    assert wrong == [], "\n".join(wrong)


def test_every_report_card_shares_a_word_with_its_page():
    """A weaker net, cast wider: a card has to be recognisably the page's.

    Catches the next copy-paste even when both titles happen to be about
    receipts, or both about dues.
    """
    ignore = {"download", "excel", "preview", "preview/excel", "all", "report", "the", "pdf", "student"}
    wrong = []
    for page in sorted(REPORTS.glob("*/page.tsx")):
        page_title, cards = _titles(page)
        if not page_title or not cards:
            continue
        page_words = {w for w in re.findall(r"[a-z]+", page_title.lower())} - ignore
        for card in cards:
            card_words = {w for w in re.findall(r"[a-z]+", card.lower())} - ignore
            if page_words and card_words and not (page_words & card_words):
                wrong.append(f"{page.parent.name}: page {page_title!r} vs card {card!r}")
    assert wrong == [], "\n".join(wrong)


def test_the_rest_of_the_card_is_untouched():
    """Only the name changed; the filters the case drives are all still there."""
    source = DUE_PAYMENT.read_text()
    for control in (
        'name="session"', 'name="start"', 'name="end"', 'name="class"', 'name="feeType"',
        'label="Only Due Payment"', 'label="Both Due And Paid Payment"',
    ):
        assert control in source, f"{control} is gone from the due-payment card"
    assert 'Due payment Excel ready' in source
    assert '-due-payments-' in source
