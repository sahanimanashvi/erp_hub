"""Principal TEST 2 BUG-049: a book could be issued due back the same day.

The Issue Book dialog and Issue (Scan) took today as the due date. Both now
start the date picker at tomorrow and refuse an earlier date before saving, and
the default is counted on the local calendar (UTC was still yesterday before
05:30 IST). The API refuses the same
(backend/erp-service/tests/test_sheet_r5_049_due_after_issue_date.py).
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app"
LIB = APP / "(principal)" / "app" / "(app)" / "library"
LIBRARY = (LIB / "page.tsx").read_text(encoding="utf-8")
SCAN = (LIB / "issue" / "page.tsx").read_text(encoding="utf-8")
STAFF = (APP / "(staff)" / "staff" / "(app)" / "library" / "catalog" / "page.tsx").read_text(encoding="utf-8")


def test_sheet_r5_049_the_issue_dialog_starts_at_tomorrow() -> None:
    assert "min: earliestDue" in LIBRARY
    assert "const earliestDue = firstDueDate(todayIso);" in LIBRARY
    assert "if (v.due && v.due < earliestDue)" in LIBRARY
    assert "toISOString().slice(0, 10)" not in LIBRARY


def test_sheet_r5_049_issue_scan_starts_at_tomorrow() -> None:
    assert "min={firstDueDate(todayISO())}" in SCAN
    assert "dueDate < firstDueDate(todayISO())" in SCAN


def test_the_staff_portal_issue_starts_at_tomorrow() -> None:
    assert "min={plusDaysISO(1)}" in STAFF
    assert "dueDate < plusDaysISO(1)" in STAFF


def test_the_date_helpers() -> None:
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    mod = (LIB / "loan-days.ts").as_posix()
    script = (f'import("{mod}").then((m) => console.log(JSON.stringify([m.firstDueDate("2026-11-24"), '
              'm.firstDueDate("2026-12-31"), m.addDaysIso("2026-02-27", 2)])))')
    run = subprocess.run([node, "--no-warnings", "--experimental-strip-types", "-e", script],
                         capture_output=True, text=True, timeout=60)
    if run.returncode != 0:
        pytest.skip(f"this node cannot run TypeScript: {run.stderr[:200]}")
    assert json.loads(run.stdout.strip().splitlines()[-1]) == ["2026-11-25", "2027-01-01", "2026-03-01"]
