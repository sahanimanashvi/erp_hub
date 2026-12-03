"""PP-160: an issued certificate opens from Documents, as it does from Certificates.

On /parent/documents every certificate row (e.g. Character Certificate,
CERT-2026-00070) said only "Collect from the school office", while /parent/certificates
offered View on the same certificate. Documents now opens it in the same preview,
from the same per-child list.
"""

from __future__ import annotations

import pathlib

APP = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)"
DOCS = (APP / "documents" / "page.tsx").read_text()
CERTS = (APP / "certificates" / "page.tsx").read_text()


def test_pp_160_issued_certificates_open_in_the_same_preview():
    assert 'view: c.status === "issued" || c.status === "verified" ? () => setPreview(c) : undefined' in DOCS
    assert "<CertificatePreview cert={preview}" in DOCS and "<CertificatePreview cert={preview}" in CERTS


def test_pp_160_both_pages_read_the_same_certificates():
    assert "api.childCertificates(" in DOCS and "api.childCertificates(" in CERTS


def test_pp_160_a_certificate_is_never_sent_to_the_office_when_it_can_be_viewed():
    assert "Collect from the school office" not in DOCS
    assert "Available once issued" in DOCS  # requested, not yet issued: nothing to open yet
