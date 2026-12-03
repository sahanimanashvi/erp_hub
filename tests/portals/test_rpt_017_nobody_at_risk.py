"""RPT-017: with nobody at risk the panel says so, with no emoji and no counters.

There is no JS test runner in this frontend, so this reads the source as RPT-032's
do; the browser walk in the PR covers what the page shows.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "dashboard" / "page.tsx"
).read_text(encoding="utf-8")


def test_rpt_017_message_has_no_emoji():
    assert "No students flagged — everyone's on track\"" in PAGE


def test_rpt_017_counters_only_show_with_somebody_flagged():
    gate = PAGE.index("{riskQ.data?.at_risk?.length ? (")
    assert gate < PAGE.index("{riskQ.data.counts.high} high")
