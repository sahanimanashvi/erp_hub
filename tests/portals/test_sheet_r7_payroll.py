"""Principal bug sheet, round 7: two rows the owner decided.

BUG-34   Employee Payroll Details, salary bank account: "there is no mandatory
         icon". Owner: the bank account (holder, account number, IFSC) is
         mandatory only while the salary is paid by bank transfer. A "Salary
         paid by" select (Bank transfer / Cash / Cheque, default Bank transfer)
         is kept in the bank details JSON; the three fields carry a red star
         only while it is Bank transfer, and a refused save says so beside each
         empty one. The API refuses too (erp-service
         tests/test_sheet_r7_34_salary_pay_mode.py).
BUG-241  Income And Expense Head, opening balance: "it saving with OP 0".
         Owner: 0 stays allowed, negatives blocked. Every opening balance box
         now says so under it, and the head form says a new head starts at 0.
"""

from __future__ import annotations

import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[3]
ERP = ROOT / "ERP_SMS"
APP = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
LIB = ERP / "frontend" / "website" / "portals" / "principal" / "lib"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


DETAILS = read(APP / "employee-salary" / "payroll-details" / "page.tsx")
PROBLEM = DETAILS[DETAILS.index("function problem()"):DETAILS.index("const save = useMutation")]
BANK_FORM = DETAILS[DETAILS.index("Salary bank account</h3>"):DETAILS.index("{err && <p")]
TYPES = read(ERP / "packages" / "shared-api" / "src" / "types.ts")
API = read(ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "payroll_files.py")


# ---- BUG-34 ------------------------------------------------------------------

def test_the_form_has_a_payment_mode_that_defaults_to_bank_transfer() -> None:
    assert '{ value: "bank", label: "Bank transfer" }' in DETAILS
    assert '{ value: "cash", label: "Cash" }' in DETAILS
    assert '{ value: "cheque", label: "Cheque" }' in DETAILS
    # Anything that is not cash or cheque (including no field at all) reads as a bank transfer.
    assert 'return bank.pay_mode === "cash" || bank.pay_mode === "cheque" ? bank.pay_mode : "bank";' in DETAILS
    assert '<Field label="Salary paid by"' in BANK_FORM
    assert 'onChange={(v) => bk("pay_mode", v)}' in BANK_FORM
    assert 'pay_mode?: "bank" | "cash" | "cheque" | null' in TYPES


def test_the_three_bank_fields_are_starred_only_for_a_bank_transfer() -> None:
    assert 'const needBank = payMode(draft.bank) === "bank";' in DETAILS
    for label in ("Account holder", "Account number", "IFSC"):
        assert f'<ReqField label="{label}" required={{needBank}}>' in BANK_FORM
    # ReqField draws the red star from `required`.
    assert '{required && <span className="text-rose-600" aria-hidden="true"> *</span>}' in DETAILS
    assert BANK_FORM.count("aria-required={needBank}") == 3


def test_a_refused_save_names_the_empty_field_beside_it() -> None:
    assert "if (needBank) {" in PROBLEM
    assert "Salary is paid by bank transfer, so enter ${f.what} (or choose Cash or Cheque)." in PROBLEM
    for key in ("holder", "account_no", "ifsc"):
        assert f"miss(needBank, draft.bank.{key})" in BANK_FORM
    assert "Enter the name on the bank account: the salary goes by bank transfer." in BANK_FORM
    assert "Enter the account number: the salary goes by bank transfer." in BANK_FORM
    assert "Enter the IFSC: the salary goes by bank transfer." in BANK_FORM
    # The bank check comes before the early return for saves that do not touch the account.
    assert PROBLEM.index("if (needBank) {") < PROBLEM.index('if (!(bk("account_no") || bk("ifsc"))) {')


def test_cash_and_cheque_employees_are_not_listed_as_missing_an_account() -> None:
    assert 'payMode(r.bank) === "bank" && (!r.bank.account_no || !r.bank.ifsc)' in DETAILS
    assert "Paid by {payMode(r.bank)}" in DETAILS


def test_the_api_holds_the_same_rule() -> None:
    assert "pay_mode: str | None = None" in API
    assert 'PAY_MODES = ("bank", "cash", "cheque")' in API
    assert "check_bank_required(payroll, changed)" in API
    assert 'raise ValidationError(f"Salary is paid by bank transfer, so enter {what} (or choose Cash or Cheque).")' in API


# ---- BUG-241 -----------------------------------------------------------------

AMOUNT = read(LIB / "amount-input.ts")
ACCOUNT = read(APP / "finance" / "account" / "page.tsx")
CHART = read(APP / "finance" / "chart-of-accounts" / "page.tsx")
HEAD = read(APP / "finance" / "head" / "page.tsx")


def test_every_opening_balance_box_says_0_or_more() -> None:
    assert 'export const OPENING_HINT = "0 or more. A new account or head usually starts at 0. Negative amounts are not accepted.";' in AMOUNT
    assert "{OPENING_HINT} It is what the account holds on its start date." in ACCOUNT
    assert 'hint={openingNote ? undefined : OPENING_HINT}' in CHART
    for src in (ACCOUNT, CHART):
        assert 'import { nonNegativeAmount, OPENING_HINT } from "@principal/lib/amount-input";' in src


def test_the_boxes_keep_min_0_and_the_negative_refusal() -> None:
    assert "min: 0," in AMOUNT
    assert 'export const NEGATIVE_OPENING = "An opening balance cannot be negative. Enter 0 or more.";' in AMOUNT
    assert "<input {...nonNegativeAmount(balance, setBalance, undefined, setBalanceNote)}" in ACCOUNT
    assert 'if (balanceMoved && Number(balance) < 0) return notify("Opening balance cannot be negative");' in ACCOUNT
    assert "<input {...nonNegativeAmount(draft.opening," in CHART
    assert 'if (!Number.isFinite(n) || n < 0) throw new Error("The opening balance is an amount of 0 or more");' in CHART


def test_the_head_form_says_a_new_head_starts_at_0() -> None:
    assert 'data-testid="head-opening-note"' in HEAD
    assert "A new head starts at an opening balance of 0, which is correct" in HEAD
    assert "Opening balances are 0 or more, never negative" in HEAD
    assert '<Link href="/finance/account"' in HEAD and '<Link href="/finance/chart-of-accounts"' in HEAD
    assert 'import Link from "@principal/link";' in HEAD
