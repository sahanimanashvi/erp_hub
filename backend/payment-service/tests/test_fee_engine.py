"""The fee engine's arithmetic, to the paisa.

Master spec §60 lists fee calculations, discounts and late fees as the first
things to unit test, and §61 asks for the whole chain: structure → assignment →
invoice → payment → receipt → balance. These are the rules a parent argues about
at a counter, so they are tested as rules, not as code paths.
"""

from __future__ import annotations

import os
from datetime import date
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.fee_engine import (  # noqa: E402
    FREQUENCIES,
    PERIODS_PER_YEAR,
    Charge,
    Concession,
    build_bill,
    installment_dates,
    late_fee,
    money,
    payment_status,
    period_amount,
    reduce_line,
)

D = Decimal
TUITION = "c-tuition"
BUS = "c-bus"


def charge(component=TUITION, name="Tuition", amount="2000", **kw) -> Charge:
    return Charge(component_id=component, component_name=name, amount=D(amount), **kw)


# ---- money ----

def test_money_rounds_half_up_the_way_a_counter_does():
    assert money("10.005") == D("10.01")
    assert money("10.004") == D("10.00")
    assert money(None) == D("0.00")


def test_totals_do_not_drift_over_a_year_of_monthly_invoices():
    monthly = money("2000.00")
    assert sum([monthly] * 12) == D("24000.00")


# ---- frequencies ----

def test_a_structures_amount_is_per_occurrence_not_per_year():
    # A monthly tuition of 2,000 is 2,000 a month. Dividing an annual figure by
    # twelve is what produces the recurring rounding argument.
    assert period_amount(D("2000"), "MONTHLY") == D("2000.00")
    assert period_amount(D("24000"), "YEARLY") == D("24000.00")


def test_custom_splits_across_its_own_installments():
    assert period_amount(D("9000"), "CUSTOM", installments=3) == D("3000.00")


def test_custom_has_no_fixed_period_count_so_callers_must_handle_it():
    assert "CUSTOM" in FREQUENCIES
    assert "CUSTOM" not in PERIODS_PER_YEAR


# ---- concessions ----

def test_a_percentage_concession_comes_off_the_gross():
    off, applied = reduce_line(D("2000"), [Concession("1", "Sibling 10%", "sibling", "percent", D("10"))])
    assert off == D("200.00") and applied == ["Sibling 10%"]


def test_two_concessions_are_independent_of_the_order_they_were_created_in():
    a = Concession("1", "A 10%", "discount", "percent", D("10"))
    b = Concession("2", "B 20%", "scholarship", "percent", D("20"))
    assert reduce_line(D("1000"), [a, b])[0] == reduce_line(D("1000"), [b, a])[0] == D("300.00")


def test_a_fixed_concession_comes_off_what_is_left():
    off, _ = reduce_line(
        D("1000"),
        [Concession("1", "10%", "discount", "percent", D("10")),
         Concession("2", "Rs 500 off", "discount", "fixed", D("500"))],
    )
    assert off == D("600.00")


def test_a_concession_cannot_take_a_line_below_zero():
    # A scholarship bigger than the fee is a free line, never a credit the ERP
    # would then owe somebody.
    off, _ = reduce_line(D("500"), [Concession("1", "Full waiver", "waiver", "fixed", D("5000"))])
    assert off == D("500.00")


def test_a_capped_percentage_stops_at_its_cap():
    off, _ = reduce_line(
        D("10000"),
        [Concession("1", "20% up to 1000", "scholarship", "percent", D("20"), max_amount=D("1000"))],
    )
    assert off == D("1000.00")


def test_a_component_scoped_concession_leaves_other_components_alone():
    bill = build_bill(
        [charge(), charge(component=BUS, name="Transport", amount="1500")],
        [Concession("1", "Bus 50%", "discount", "percent", D("50"), component_id=BUS)],
    )
    by_component = {line.component_id: line for line in bill.lines}
    assert by_component[TUITION].discount == D("0.00")
    assert by_component[BUS].discount == D("750.00")


def test_a_blanket_concession_touches_every_component():
    bill = build_bill(
        [charge(), charge(component=BUS, name="Transport", amount="1500")],
        [Concession("1", "Staff ward 100%", "staff_ward", "percent", D("100"))],
    )
    assert bill.discount_total == D("3500.00") and bill.net_total == D("0.00")


# ---- the bill ----

def test_the_bill_totals_are_the_sum_of_its_lines():
    bill = build_bill([charge(), charge(component=BUS, name="Transport", amount="1500")])
    assert bill.subtotal == D("3500.00")
    assert bill.net_total == D("3500.00")
    assert len(bill.lines) == 2


def test_tax_applies_after_the_discount_not_before():
    bill = build_bill(
        [charge(amount="1000", taxable=True, tax_rate=D("18"))],
        [Concession("1", "50%", "discount", "percent", D("50"))],
    )
    line = bill.lines[0]
    assert line.discount == D("500.00")
    assert line.tax_amount == D("90.00")  # 18% of 500, not of 1000
    assert line.amount == D("590.00")


def test_a_component_with_no_tax_rate_is_not_taxed():
    bill = build_bill([charge(taxable=False, tax_rate=D("18"))])
    assert bill.tax_total == D("0.00") and bill.net_total == D("2000.00")


def test_a_zero_priced_component_is_not_billed_at_all():
    # A line reading 0.00 invites a parent to ask what it is for, and the answer
    # is nothing.
    bill = build_bill([charge(amount="0"), charge(component=BUS, amount="100")])
    assert len(bill.lines) == 1 and bill.net_total == D("100.00")


def test_a_bill_with_nothing_to_charge_is_empty_rather_than_a_zero_invoice():
    assert build_bill([]).is_empty
    assert build_bill([charge(amount="0")]).is_empty


def test_a_line_names_the_concessions_that_reduced_it():
    bill = build_bill([charge()], [Concession("1", "Sibling 10%", "sibling", "percent", D("10"))])
    assert bill.lines[0].concessions == ["Sibling 10%"]


def test_an_installment_label_reaches_the_line_description():
    bill = build_bill([charge(installment_label="Term 1")])
    assert bill.lines[0].description == "Tuition — Term 1"


# ---- late fees ----

DUE = date(2026, 4, 10)


def test_no_late_fee_on_the_day_it_is_due():
    assert late_fee(outstanding=D("1000"), due_date=DUE, on=DUE,
                    fee_type="fixed", value=D("100")) == D("0.00")


def test_the_grace_period_is_respected():
    # The most common fee complaint is a late fee that started on the due date.
    args = dict(outstanding=D("1000"), due_date=DUE, fee_type="fixed", value=D("100"),
                grace_days=5)
    assert late_fee(on=date(2026, 4, 15), **args) == D("0.00")
    assert late_fee(on=date(2026, 4, 16), **args) == D("100.00")


def test_a_percentage_late_fee_is_of_what_is_outstanding():
    assert late_fee(outstanding=D("2000"), due_date=DUE, on=date(2026, 5, 1),
                    fee_type="percent", value=D("2")) == D("40.00")


def test_a_per_day_late_fee_counts_days_past_the_grace_period():
    assert late_fee(outstanding=D("5000"), due_date=DUE, on=date(2026, 4, 20),
                    fee_type="per_day", value=D("10"), grace_days=0) == D("100.00")


def test_a_per_day_late_fee_stops_at_its_cap():
    # Without a cap a forgotten invoice grows without limit, and the first person
    # to notice is a parent with an impossible bill.
    assert late_fee(outstanding=D("50000"), due_date=DUE, on=date(2027, 4, 10),
                    fee_type="per_day", value=D("10"), cap=D("500")) == D("500.00")


def test_a_late_fee_never_exceeds_the_debt_it_is_charged_on():
    assert late_fee(outstanding=D("50"), due_date=DUE, on=date(2026, 6, 1),
                    fee_type="fixed", value=D("500")) == D("50.00")


def test_nothing_outstanding_means_nothing_late():
    assert late_fee(outstanding=D("0"), due_date=DUE, on=date(2027, 1, 1),
                    fee_type="percent", value=D("10")) == D("0.00")


def test_no_rule_and_no_due_date_mean_no_late_fee():
    assert late_fee(outstanding=D("1000"), due_date=None, on=date(2027, 1, 1),
                    fee_type="fixed", value=D("100")) == D("0.00")
    assert late_fee(outstanding=D("1000"), due_date=DUE, on=date(2027, 1, 1),
                    fee_type="none", value=D("100")) == D("0.00")


# ---- statuses ----

def test_status_is_derived_from_the_money_so_a_part_payment_is_never_paid():
    assert payment_status(net_total=D("1000"), paid=D("0"), on=DUE, due_date=None) == "pending"
    assert payment_status(net_total=D("1000"), paid=D("400")) == "partial"
    assert payment_status(net_total=D("1000"), paid=D("1000")) == "paid"
    assert payment_status(net_total=D("1000"), paid=D("1500")) == "paid"


def test_overdue_is_a_view_of_an_unpaid_invoice_not_a_state_to_remember():
    assert payment_status(net_total=D("1000"), paid=D("0"), due_date=DUE,
                          on=date(2026, 5, 1)) == "overdue"
    # A payment tomorrow makes it paid; nothing has to change it back.
    assert payment_status(net_total=D("1000"), paid=D("1000"), due_date=DUE,
                          on=date(2026, 5, 1)) == "paid"


def test_a_cancelled_invoice_says_so_whatever_its_money_says():
    assert payment_status(net_total=D("1000"), paid=D("1000"), cancelled=True) == "cancelled"


def test_refunds_are_distinguishable_from_each_other():
    assert payment_status(net_total=D("1000"), paid=D("1000"), refunded=D("1000")) == "refunded"
    assert payment_status(net_total=D("1000"), paid=D("1000"),
                          refunded=D("400")) == "partially_refunded"


def test_a_refund_on_an_invoice_still_owing_keeps_it_open():
    # Part-paid, part of that refunded: the rest is still owed and still collected.
    assert payment_status(net_total=D("1000"), paid=D("400"), refunded=D("100")) == "partial"
    assert payment_status(net_total=D("1000"), paid=D("400"), refunded=D("400"),
                          due_date=DUE, on=date(2026, 5, 1)) == "partial"


# ---- installment dates ----

def test_monthly_generates_twelve_dates_from_the_session_start():
    dates = installment_dates("MONTHLY", session_start=date(2026, 4, 10))
    assert len(dates) == 12
    assert dates[0] == date(2026, 4, 10) and dates[-1] == date(2027, 3, 10)


def test_quarterly_and_half_yearly_step_correctly():
    q = installment_dates("QUARTERLY", session_start=date(2026, 4, 1))
    assert [d.month for d in q] == [4, 7, 10, 1]
    h = installment_dates("HALF_YEARLY", session_start=date(2026, 4, 1))
    assert [d.month for d in h] == [4, 10]


def test_a_fee_due_on_the_31st_lands_on_a_real_date_in_february():
    dates = installment_dates("MONTHLY", session_start=date(2026, 1, 31))
    assert dates[1] == date(2026, 2, 28), "clamped, not rolled into March"


def test_dates_stop_at_the_end_of_the_session():
    dates = installment_dates("MONTHLY", session_start=date(2026, 4, 1),
                              session_end=date(2026, 6, 30))
    assert len(dates) == 3


def test_custom_generates_no_dates_because_its_installments_are_rows():
    assert installment_dates("CUSTOM", session_start=date(2026, 4, 1)) == []


@pytest.mark.parametrize("freq", [f for f in FREQUENCIES if f != "CUSTOM"])
def test_every_recurring_frequency_generates_at_least_one_date(freq):
    assert installment_dates(freq, session_start=date(2026, 4, 1))


# ---- structure resolution (the rule a school will notice if it drifts) ----

class Struct:
    """A fee structure, without a database behind it."""

    def __init__(self, component_id, *, class_id=None, stream_id=None, section_id=None,
                 student_category=None, amount="1000", is_active=True,
                 effective_from=None, effective_to=None, created_at=None, frequency="YEARLY"):
        self.id = f"s-{component_id}-{class_id}-{stream_id}-{section_id}-{student_category}"
        self.component_id = component_id
        self.class_id = class_id
        self.stream_id = stream_id
        self.section_id = section_id
        self.student_category = student_category
        self.amount = D(amount)
        self.is_active = is_active
        self.effective_from = effective_from
        self.effective_to = effective_to
        self.frequency = frequency
        self.created_at = created_at or date(2026, 1, 1)


def _resolve(structures, **kw):
    from app.api.routes.fee_config import resolve_structures

    kw.setdefault("class_id", "k1")
    kw.setdefault("stream_id", None)
    kw.setdefault("section_id", "sec1")
    kw.setdefault("category", None)
    kw.setdefault("on", date(2026, 6, 1))
    return resolve_structures(structures, **kw)


def test_a_school_wide_price_applies_when_nothing_more_specific_exists():
    got = _resolve([Struct(TUITION, amount="2000")])
    assert [s.amount for s in got] == [D("2000")]


def test_the_more_specific_price_wins_and_the_student_is_not_billed_twice():
    # A school pricing tuition school-wide and then overriding it for one class
    # must bill that class once, at the override.
    got = _resolve([Struct(TUITION, amount="2000"), Struct(TUITION, class_id="k1", amount="2500")])
    assert len(got) == 1 and got[0].amount == D("2500")


def test_section_beats_class_beats_school():
    got = _resolve([
        Struct(TUITION, amount="1000"),
        Struct(TUITION, class_id="k1", amount="2000"),
        Struct(TUITION, section_id="sec1", amount="3000"),
    ])
    assert len(got) == 1 and got[0].amount == D("3000")


def test_a_price_for_another_class_is_ignored():
    got = _resolve([Struct(TUITION, class_id="other", amount="9999")])
    assert got == []


def test_a_category_price_applies_only_to_that_category():
    structures = [Struct(TUITION, amount="2000"),
                  Struct(TUITION, student_category="staff_ward", amount="0")]
    assert _resolve(structures, category="staff_ward")[0].amount == D("0")
    assert _resolve(structures, category="general")[0].amount == D("2000")


def test_an_inactive_structure_prices_nothing():
    assert _resolve([Struct(TUITION, is_active=False)]) == []


def test_a_structure_outside_its_effective_window_prices_nothing():
    assert _resolve([Struct(TUITION, effective_from=date(2026, 7, 1))], on=date(2026, 6, 1)) == []
    assert _resolve([Struct(TUITION, effective_to=date(2026, 5, 31))], on=date(2026, 6, 1)) == []
    assert _resolve([Struct(TUITION, effective_from=date(2026, 1, 1),
                            effective_to=date(2026, 12, 31))], on=date(2026, 6, 1))


def test_each_component_resolves_independently():
    got = _resolve([Struct(TUITION, amount="2000"), Struct(BUS, class_id="k1", amount="800")])
    assert {s.component_id for s in got} == {TUITION, BUS}


def test_a_later_effective_date_breaks_a_tie_between_equally_specific_prices():
    # A school correcting a price re-enters it rather than hunting for the old row.
    old = Struct(TUITION, class_id="k1", amount="2000", effective_from=date(2026, 1, 1))
    new = Struct(TUITION, class_id="k1", amount="2200", effective_from=date(2026, 4, 1))
    new.id = "newer"
    assert _resolve([old, new])[0].amount == D("2200")
    assert _resolve([new, old])[0].amount == D("2200")
