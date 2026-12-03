"""SET-007: an employee added with Designation "Accountant" gets an accountant login.

Add Employee has no Role picker and starts from the form's teacher defaults
(role Teacher, category Teaching, permission profile Teacher Default), so every
employee it added became a Teacher login and counted as teaching. The designation
now decides those, for designations that plainly name a non-teaching post. There
is no JS test runner in this frontend, so these read the source; the mapping itself
is checked by running it under node (accessForDesignation is plain code).
"""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess

import pytest

STAFF = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff"
FORM = (STAFF / "AddTeacherForm.tsx").read_text()
ADD = (STAFF / "add" / "page.tsx").read_text()


def test_set_007_add_employee_takes_its_access_from_the_designation():
    # Round 11 (BUG-06) gave the page a Role picker: the designation fills it
    # until it is picked by hand, and the Role picked decides the access.
    assert "accessForDesignation(x)?.role ?? EMPTY.role" in ADD
    assert "const f = { ...v, ...accessForRole(v.role) };" in ADD
    assert "role: mapRole(f.role || f.designation)," in ADD
    assert "const payload = toCreatePayload(f);" in ADD


def _run(designations):
    """Run accessForDesignation itself, cut out of the source, under node."""
    m = re.search(r"export function accessForDesignation\(designation: string\)[^{]*\{(.*?)\n\}\n", FORM, re.S)
    assert m, "accessForDesignation not found"
    body = m.group(1)
    script = f"function f(designation) {{{body}\n}}\nconsole.log(JSON.stringify({json.dumps(designations)}.map(f)));"
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_set_007_non_teaching_designations_get_their_own_role():
    acc, lib, hr, clerk = _run(["Accountant", "Librarian", "HR Manager", "Clerk"])
    assert acc == {"role": "Accountant", "staffCategory": "Non-Teaching", "permissionProfile": "Custom", "permissions": []}
    assert lib["role"] == "Librarian" and hr["role"] == "HR" and clerk["role"] == "Admin"
    assert clerk["staffCategory"] == "Administration"


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_set_007_teaching_designations_keep_the_teacher_defaults():
    assert _run(["Teacher", "Senior Teacher", "Head of Department", "Vice Principal",
                 "Coordinator", "PGT Mathematics", "Lab Assistant", ""]) == [None] * 8


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_set_007_a_school_title_that_only_contains_the_word_stays_a_teacher():
    # Designations are the school's own list: "Accountancy" is a commerce subject and
    # "Officer" is not "office", so these keep a teacher's access.
    assert _run(["PGT Accountancy", "Accountancy Teacher", "TGT Commerce (Accounts)", "Physical Education Officer",
                 "Library Period Teacher", "Vice Principal (Admin)"]) == [None] * 6


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_set_007_non_teaching_titles_in_other_words():
    roles = [r and r["role"] for r in _run(["Accounts Officer", "Accounts Clerk", "Office Assistant",
                                           "Administrator", "Receptionist", "Human Resources Executive"])]
    assert roles == ["Accountant", "Accountant", "Admin", "Admin", "Admin", "HR"]
