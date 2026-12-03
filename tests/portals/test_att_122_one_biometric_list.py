"""ATT-122: one Biometric Devices list, not two.

The principal portal used to carry two Biometric Devices pages with separate
records modules - /app/biometric from the sidebar ("biometric") and
/app/attendance/devices/biometric from the Attendance Overview quick action
("attendance-biometric-devices"). A device registered on one was invisible on
the other, which is what the tester saw: the quick action read "No biometric
devices yet" while the sidebar listed the device they had just added.

These read the source rather than a running portal, so they hold wherever they
run: the defect was two components claiming the same feature, and that is
visible on disk.
"""

from __future__ import annotations

import pathlib
import re

PRINCIPAL = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
)

ATTENDANCE_OVERVIEW = PRINCIPAL / "attendance" / "page.tsx"
QUICK_ACTION_ROUTE = PRINCIPAL / "attendance" / "devices" / "biometric" / "page.tsx"
SIDEBAR_ROUTE = PRINCIPAL / "biometric" / "page.tsx"


def test_only_one_page_owns_the_biometric_device_list() -> None:
    """No page may re-declare the device list under its own records module."""
    offenders = [
        path.relative_to(PRINCIPAL).as_posix()
        for path in PRINCIPAL.rglob("page.tsx")
        if 'module="attendance-biometric-devices"' in path.read_text()
    ]
    assert offenders == [], (
        "these pages keep a second Biometric Devices list, so devices added from "
        f"the sidebar are invisible there: {offenders}"
    )


def test_the_sidebar_page_is_the_one_list() -> None:
    assert 'module="biometric"' in SIDEBAR_ROUTE.read_text()


def test_the_attendance_quick_action_opens_that_same_list() -> None:
    """The quick action is the route the tester took to find the empty list."""
    source = ATTENDANCE_OVERVIEW.read_text()
    quick_actions = source[source.index("const quickActions") :]
    entry = next(
        line for line in quick_actions.splitlines() if "Biometric Devices" in line
    )
    href = re.search(r'href:\s*"([^"]+)"', entry)
    assert href is not None, f"no href in the quick action: {entry}"
    assert href.group(1) == "/biometric", (
        "the Biometric Devices quick action must open the one list at "
        f"/app/biometric, not {href.group(1)}"
    )


def test_the_old_quick_action_address_still_leads_there() -> None:
    """Old links and bookmarks keep working instead of 404ing."""
    source = QUICK_ACTION_ROUTE.read_text()
    assert "redirect" in source and '"/biometric"' in source
    assert "RecordsModule" not in source
