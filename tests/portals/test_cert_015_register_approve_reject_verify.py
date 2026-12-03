"""CERT-015: the certificate register has the approve, reject and verify actions its subtitle names."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "certificates" / "page.tsx"


def test_a_pending_request_can_be_approved_or_rejected() -> None:
    source = PAGE.read_text(encoding="utf-8")
    pending = source[source.index('{r.status === "pending" && ('):source.index('{r.status === "issued" && (')]
    assert 'status: "issued"' in pending and ">Approve</button>" in pending
    assert "setConfirmReject(r)" in pending and ">Reject</button>" in pending


def test_rejecting_asks_first() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'statusMut.mutate({ cert: confirmReject, status: "rejected"' in source


def test_an_issued_certificate_can_be_marked_verified() -> None:
    source = PAGE.read_text(encoding="utf-8")
    issued = source[source.index('{r.status === "issued" && ('):source.index("<button onClick={() => setPreview(r)}")]
    assert 'status: "verified"' in issued and ">Mark verified</button>" in issued


def test_approving_carries_the_verify_link_because_it_issues_the_document() -> None:
    assert 'status === "issued" ? { approved_by: "Principal", verify_base_url: verifyBaseUrl() }' in PAGE.read_text(encoding="utf-8")
