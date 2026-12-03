"""Principal Members, Bulk Import, Certificates and Hostel Setup: no Quick Actions card.

Each card's actions either repeated a button already on the page, or moved to
the page's top action area; none was lost.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"


def read(*parts: str) -> str:
    return APP.joinpath(*parts, "page.tsx").read_text(encoding="utf-8")


def top(src: str) -> str:
    """The page's top action area: the StatsBar actions or the PageHeader action."""
    start = src.index("actions={") if "actions={" in src else src.index("action={")
    return src[start:src.index("\n        }\n", start)]


def test_members_moves_resend_invites_and_audit_log_to_the_top() -> None:
    src = read("members")
    assert ">Quick Actions<" not in src
    assert "quickActions" not in src and "runQuickAction" not in src
    bar = top(src)
    assert '<button data-feedback="off" onClick={resendPendingInvites} ' in bar
    assert '<button data-feedback="off" onClick={() => setModal("audit")} ' in bar
    # Resend Invites still resends every pending invite at once.
    body = src[src.index("function resendPendingInvites() {"):]
    body = body[:body.index("\n  }\n")]
    assert 'members.filter((m) => m.status === "Pending Invite")' in body
    assert "resendMut.mutateAsync(m.id)" in body
    assert '{modal === "audit" && (' in src


def test_migration_card_only_repeated_buttons_already_there() -> None:
    src = read("migration")
    assert "Quick Actions</h2>" not in src
    assert "quickActions" not in src
    bar = top(src)
    for action in ("onClick={() => setUploadOpen(true)}", "onClick={downloadTemplate}", "onClick={exportLog}"):
        assert action in bar, action
    # Retry Failed Rows is the pipeline's own button; Map Fields is the upload
    # dialog, which Upload File reopens on the chosen file.
    assert 'onClick={() => setRetrying(true)} disabled={!canRetry || busy} data-step="retry"' in src
    assert 'title={upload ? "Map Fields" : "Upload File"}' in src
    assert "Pipeline Summary" in src


def test_certificates_moves_issue_tc_and_verify_to_the_top() -> None:
    src = read("certificates")
    assert ">Quick Actions<" not in src
    assert "quickActions" not in src
    bar = top(src)
    assert 'href="/certificate/school-leaving"' in bar
    assert 'onClick={() => setQa("verify")}' in bar
    # Issue Bonafide is Generate Certificate; Edit Templates was already there.
    assert 'onClick={() => openGenerate("bonafide")}' in bar
    assert 'href="/setup/document-templates"' in bar
    assert '{qa === "verify" && <VerifyCertificateModal' in src


def test_hostel_moves_report_and_export_to_the_top() -> None:
    src = read("setup", "hostel")
    assert ">Quick Actions<" not in src
    assert "quickActions" not in src
    bar = top(src)
    assert 'onClick={() => setQa("report")}' in bar
    assert "onClick={exportHostel}" in bar
    # The row the card sat in is two columns now.
    assert "xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" in src
    assert "minmax(0,0.9fr)" not in src
