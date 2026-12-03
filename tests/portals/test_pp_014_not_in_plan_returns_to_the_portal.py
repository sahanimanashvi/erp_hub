"""PP-014: "Back to Dashboard" on the not-in-plan screen opens this portal's dashboard.

With a module off the school's plan, /parent/fees showed "This isn't in your
school's plan" correctly, but its button went to /dashboard, a 404: the shared
screen links to a plain path, and every portal is a path of the website. Each
portal's guard now hands it that portal's own dashboard. The bases are read from
each portal's link.tsx, so a portal that moves cannot be left pointing at the old one.
"""

from __future__ import annotations

import pathlib
import re

import pytest

PORTALS = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "portals"


@pytest.mark.parametrize("portal", ["parent", "principal", "staff", "student"])
def test_pp_014_the_guard_sends_back_to_this_portals_dashboard(portal):
    base = re.search(r'portalLink\("([^"]+)"\)', (PORTALS / portal / "link.tsx").read_text()).group(1)
    guard = (PORTALS / portal / "lib" / "plan-modules.tsx").read_text()
    assert f'homeHref={{inPortal("{base}", "/dashboard")}}' in guard
    assert "<NotInPlan audience=" in guard and "/>;" in guard
    assert len(re.findall(r"<NotInPlan\b", guard)) == 1
