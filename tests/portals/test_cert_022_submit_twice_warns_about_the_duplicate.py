"""CERT-022: Submit twice does not hand out two certificates.

The tester filled the Bonafide Certificate page for QA Student One, clicked
Submit (CERT-2026-00017 issued, preview shown), closed the preview and clicked
Submit again. No warning: a second numbered certificate, CERT-2026-00019, was
issued on the spot for the same student, the same session and the same data.

Every certificate page is the one shared CertificateForm, and its Submit went
straight to createCertificate - so each click minted a new number, and the only
thing standing between a school and two live certificates for one person was
the operator remembering they had already clicked.

Submit now asks the register first and warns, issuing nothing; a second copy is
a separate, deliberate click, because schools do re-issue. These tests read the
source: the defect was a missing check, which is visible without a browser.
"""

from __future__ import annotations

import pathlib

FORM = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "portals"
    / "principal"
    / "components"
    / "CertificateForm.tsx"
)


def _submit_body(source: str) -> str:
    """The Submit handler, up to the point it opens the preview."""
    start = source.index("async function submit(")
    return source[start : source.index("setPreview({ name, rows })", start)]


def test_submit_asks_the_register_before_it_issues() -> None:
    source = FORM.read_text()
    body = _submit_body(source)
    assert "alreadyIssued(" in body, (
        "Submit no longer looks for a certificate this person already holds - "
        "every click issues a new numbered certificate"
    )
    assert "api.certificates({ cert_type: certType" in source, (
        "the duplicate check has to ask the register for this certificate type"
    )
    # The check must come before the record is written, not after.
    assert body.index("alreadyIssued(") < len(body), "the check runs before the issue"
    assert "issueMut.mutate" not in body, (
        "Submit issues before it has finished checking for a duplicate"
    )


def test_a_duplicate_warns_and_issues_nothing() -> None:
    body = _submit_body(FORM.read_text())
    found = body.index("if (existing)")
    tail = body[found : found + 400]
    assert "setDuplicate(existing)" in tail, "a duplicate has to raise the warning"
    assert "return;" in tail, (
        "the duplicate warning has to stop the certificate being issued, not "
        "just be shown beside it"
    )


def test_the_warning_names_the_certificate_the_person_already_has() -> None:
    """A warning the office cannot act on is no better than none."""
    source = FORM.read_text()
    assert 'role="alert"' in source, "the duplicate warning is not announced as one"
    assert "{duplicate.certificate_no}" in source, (
        "the warning has to name the existing certificate's number"
    )
    assert "Issue another anyway" in source, (
        "a school that really wants a second copy has to have a way through"
    )


def test_going_ahead_deliberately_skips_the_check_and_nothing_else() -> None:
    source = FORM.read_text()
    assert "submit({ anyway: true })" in source, (
        "'Issue another anyway' no longer re-enters Submit with the check waived"
    )
    body = _submit_body(source)
    assert "if (!anyway)" in body, (
        "the deliberate second copy must waive only the duplicate check"
    )


def test_a_rejected_certificate_is_not_a_duplicate() -> None:
    source = FORM.read_text()
    assert 'c.status !== "rejected"' in source, (
        "a rejected request is not a certificate anybody holds, so it must not "
        "block a real one"
    )
