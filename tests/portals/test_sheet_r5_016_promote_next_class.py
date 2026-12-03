"""Principal TEST 2 BUG-016: Promote Students offers only the next class up, or the same class.

The "Into class and section" picker listed every section of the target session,
so Class 1 could be "promoted" straight into Class 7, or moved down a class.
The API refuses the same (backend/erp-service/tests/test_sheet_r5_016_*.py).
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "students" / "promote" / "page.tsx").read_text(encoding="utf-8")
HELPER = WEB / "portals" / "principal" / "lib" / "promotion-steps.ts"


def _node(expr: str):
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    script = f'import("{HELPER.as_posix()}").then((m) => console.log(JSON.stringify({expr})))'
    run = subprocess.run([node, "--no-warnings", "--experimental-strip-types", "-e", script],
                         capture_output=True, text=True, timeout=60)
    if run.returncode != 0:
        pytest.skip(f"this node cannot run TypeScript: {run.stderr[:200]}")
    return json.loads(run.stdout.strip().splitlines()[-1])


LADDER = 'const L = ["Nursery","LKG","UKG",...Array.from({length:12},(_,i)=>`Class ${i+1}`)].map((n)=>({name:n,level:0}));'


def test_sheet_r5_016_the_rule_one_class_up_or_the_same() -> None:
    got = _node(
        "(() => { " + LADDER + " const s = (a, b) => m.promotionStep({name:a,level:0},{name:b,level:0},L);"
        " return [s('Class 1','Class 7'), s('Class 1','Class 2'), s('Class 1','Class 1'), s('Class 5','Class 4'),"
        " s('UKG','Class 1'), s('Nursery','UKG'), m.nextRung({name:'Class 12'}, L)]; })()"
    )
    assert got == ["not-allowed", "promote", "repeat", "not-allowed", "promote", "not-allowed", None]


def test_sheet_r5_016_the_target_picker_is_filtered_by_the_rule() -> None:
    assert 'from "@principal/lib/promotion-steps"' in PAGE
    assert "const toOptions = sectionsOf(toSession).filter(allowedFrom(fromSection));" in PAGE
    assert 'promotionStep(from, o.klass, ladder) !== "not-allowed"' in PAGE


def test_demotion_is_no_longer_offered() -> None:
    assert "demote" not in PAGE


def test_the_check_refuses_before_the_round_trip_and_explains_the_top_class() -> None:
    check = PAGE[PAGE.index("const check = () => {"):PAGE.index("dryRun.mutate();")]
    assert "allowedFrom(fromSection)(toSec)" in check
    assert "Bulk Update" in PAGE and 'data-testid="promote-step-hint"' in PAGE
