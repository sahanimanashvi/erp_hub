"""Principal BUG-258 (re-test failed): "20335-5003" in Assign Student To Route's
Session filter.

The first fix stopped a new session being saved under such a name, but the one
already saved was still listed by every picker. Pickers now offer only sessions
named by their years (sessionNameProblem): Assign Student To Route's Session
filter and every screen that uses useSessionNames. The saved row is left alone;
when a school has no validly named session at all, its sessions are still
offered so the picker is never empty. These run the rule under node.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
NAME_RULES = WEB / "portals" / "principal" / "lib" / "name-rules.ts"
ACADEMICS = (WEB / "portals" / "principal" / "lib" / "academics.ts").read_text()
ASSIGN = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "assign-student" / "page.tsx").read_text()

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def _real(names: list[str]) -> list[str]:
    script = (f"import {{ realSessionNames }} from {json.dumps(str(NAME_RULES))};"
              f"console.log(JSON.stringify(realSessionNames({json.dumps(names)})));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@needs_node
def test_a_garbage_session_is_not_offered():
    assert _real(["2025-26", "20335-5003", "2026-2027", "abcd"]) == ["2025-26", "2026-2027"]


@needs_node
def test_a_school_with_only_odd_names_still_has_a_picker():
    assert _real(["20335-5003"]) == ["20335-5003"]


def test_assign_student_filters_its_session_options():
    assert "realSessionNames(allYears.map((y) => y.name))" in ASSIGN
    assert ".filter((y) => realYearNames.has(y.name) || y.id === fYear)" in ASSIGN


def test_every_session_picker_reads_the_filtered_list():
    assert "return realSessionNames([...years]" in ACADEMICS
