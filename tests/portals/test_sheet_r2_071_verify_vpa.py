"""Principal bug sheet, round 2, BUG-71: "Add a [Verify VPA] button next to the
School's UPI ID field to validate active handles before saving."

The first fix showed its Verify button only on a server with Razorpay keys, so
on the tester's server there was no button and any UPI ID saved. Now:

- Verify VPA is always beside the UPI ID. With Razorpay it asks Razorpay
  whether the ID is active and whose it is; without, it checks the shape and
  that the handle is a UPI app's or bank's (skolar_common.upi), and says
  "Format verified ... not that the account is active" - never "active".
- Save UPI needs a changed UPI ID to have passed Verify VPA (and is disabled
  until it has); the API refuses one that fails anyway (erp-service
  setting_rules "upi_settings", tests/test_sheet_r2_071_upi_id_checked_before_saving.py).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "fees" / "settings" / "page.tsx").read_text(encoding="utf-8")
API = (ERP / "packages" / "shared-api" / "src" / "endpoints.ts").read_text(encoding="utf-8")
ROUTE = (ERP / "backend" / "payment-service" / "app" / "api" / "routes" / "payments.py").read_text(encoding="utf-8")


def test_the_button_is_always_there() -> None:
    assert "Verify VPA" in PAGE
    assert "{vpaCheckQ.data?.available && (" not in PAGE, "the button must not hide without Razorpay"
    assert "onClick={() => verify.mutate(vpaNow)}" in PAGE


def test_saving_a_new_id_needs_it_verified() -> None:
    assert 'if (vpaChanged && !verified) throw new Error("Press Verify VPA to check this UPI ID before saving it");' in PAGE
    assert "if (vpaChanged && verified && !verified.valid)" in PAGE
    assert "disabled={vpaChanged && !verified?.valid}" in PAGE
    # The check counts only for the ID now in the box.
    assert "normVpa(verify.data.vpa) === vpaNow" in PAGE


def test_the_words_claim_no_more_than_was_checked() -> None:
    verdict = PAGE[PAGE.index("function VpaVerdict("):]
    assert 'result.checked === "razorpay" && result.active && result.valid' in verdict
    assert "Verified with Razorpay: an active UPI ID" in verdict
    assert "Format verified" in verdict and "not that the account is active" in verdict
    format_branch = verdict[verdict.index("if (result.valid) {"):]
    assert "active UPI ID" not in format_branch.split("return (", 2)[1]


def test_the_api_checks_without_razorpay_too() -> None:
    assert 'return {**out, "valid": shape.ok, "customer_name": None, "checked": "format"}' in ROUTE
    assert 'checked: "razorpay" | "format"' in API
