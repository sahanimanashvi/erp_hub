"""Principal BUG-259 (re-test failed): junk entries in Student Pickup Id Print's
Class dropdown.

The page listed every class record's name, from every session: the first fix
only stopped new junk names being saved, so the ones already saved stayed on
the list. The Class list now holds the picked session's classes, by level,
each name once, and only names that pass classNameProblem (which also refuses
"1234567", "Class 99999", "aaaa" and consonant runs now). useClassNames and
Assign Student To Route's Class filter offer only real names too.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
NAME_RULES = WEB / "portals" / "principal" / "lib" / "name-rules.ts"
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "students" / "pickup-id" / "page.tsx").read_text()
ACADEMICS = (WEB / "portals" / "principal" / "lib" / "academics.ts").read_text()
ASSIGN = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "assign-student" / "page.tsx").read_text()
PY_RULES = (ERP / "backend" / "erp-service" / "app" / "name_rules.py").read_text()

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def _real(names: list[str]) -> list[str]:
    script = (f"import {{ realClassNames }} from {json.dumps(str(NAME_RULES))};"
              f"console.log(JSON.stringify(realClassNames({json.dumps(names)})));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@needs_node
def test_junk_class_names_are_not_offered():
    names = ["Nursery", "LKG", "Class 5", "XI Science", "12", "@@@", "test", "1234567", "aaaa", "sdfgh", "Class 99999", "<b>"]
    assert _real(names) == ["Nursery", "LKG", "Class 5", "XI Science", "12"]


def test_the_pickup_page_lists_the_sessions_real_classes():
    block = PAGE[PAGE.index("const yearsQ = useQuery"):PAGE.index("const sectionInfo")]
    assert "c.academic_year_id === yearId" in block
    assert ".filter((c) => isRealClassName(c.name))" in block
    # In teaching order, read from the name rather than `level` (Teacher BUG-005).
    assert ".sort(compareClasses)" in block
    # Changing the session clears a class from another session.
    assert 'onChange={(v) => { setSession(v); setKlass(""); }}' in PAGE


def test_the_shared_class_list_and_assign_filter_drop_junk():
    assert "realClassNames(" in ACADEMICS
    assert "isRealClassName(c.name) || c.id === fClass" in ASSIGN


def test_the_api_refuses_the_same_new_names():
    assert 're.search(r"\\d{5,}", n)' in PY_RULES
