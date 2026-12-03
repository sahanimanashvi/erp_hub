"""Principal bug sheet, round 6 re-test fails: Setup and Finance.

* BUG-014 (Fee Estimator): the category picked there is the school's fee plan
  (Setup > Fee Plans, what Student Admission's "Fee Plan" field picks), not the
  caste category (General, OBC, SC…) the admission form also asks.
* BUG-241 (opening balance): a minus typed or a negative pasted is said at the
  box, and Create Finance Account no longer starts at a 0 that a refused
  negative silently became. 0 itself stays a real opening balance.
* BUG-324 (Notification Templates): a saved wording with a variable inside a
  word is not sent (the built-in wording goes instead, skolar_common; tests in
  erp-service test_sheet_r6_324_broken_template_not_sent.py), the screen says
  so, and Test Notification sends the sample-filled text, not "{school_name}".
* TEST 2 BUG-038 (School Profile): the Country list really is A to Z, Other last.
* TEST 2 BUG-041 (Members & access): the row menu and the quick actions act on
  the membership picked, not the first one with that email or name.

Helpers are run for real through Node (type annotations stripped).
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
LIB = WEB / "portals" / "principal" / "lib"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def node(tmp: pathlib.Path, files: dict[str, str], main: str) -> object:
    exe = shutil.which("node")
    if not exe:
        pytest.skip("node is not installed")
    for name, text in files.items():
        (tmp / name).write_text(text, encoding="utf-8")
    run = subprocess.run([exe, "--experimental-strip-types", "--no-warnings", str(tmp / main)],
                         capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


# ---- BUG-014: the Fee Estimator offers fee plans -----------------------------
ESTIMATOR = read(APP / "admissions" / "fee-estimator" / "page.tsx")


def test_the_estimator_lists_the_schools_fee_plans_not_caste_categories() -> None:
    assert "STUDENT_CATEGORIES" not in ESTIMATOR
    assert 'import { useFeePlanNames } from "@principal/lib/fees";' in ESTIMATOR
    assert "const feePlans = useFeePlanNames();" in ESTIMATOR
    assert "const names = [...feePlans];" in ESTIMATOR
    assert '<Field label="Fee plan"' in ESTIMATOR
    assert "Student category" not in ESTIMATOR
    # The same list Student Admission's Fee Plan field uses.
    start = read(APP / "admissions" / "start" / "page.tsx")
    assert "const FEE_PLANS = useFeePlanNames();" in start
    assert '<Lbl req>Fee Plan</Lbl><Sel value={f.feePlan}' in start
    # The chosen plan still prices the estimate: a fee structure priced for it applies.
    assert "student_category: category || undefined" in ESTIMATOR


# ---- BUG-241: a refused negative is said, and nothing defaults to 0 ----------
HELPER = read(LIB / "amount-input.ts")
ACCOUNT = read(APP / "finance" / "account" / "page.tsx")
CHART = read(APP / "finance" / "chart-of-accounts" / "page.tsx")


def test_the_box_says_when_a_negative_is_refused(tmp_path) -> None:
    src = HELPER.replace('import type { ChangeEvent, KeyboardEvent } from "react";', "")
    out = node(tmp_path, {"amount.ts": src, "main.ts": """
import { nonNegativeAmount, NEGATIVE_OPENING } from "./amount.ts";
const log: string[] = []; const notes: string[] = [];
const p = nonNegativeAmount("", (v) => log.push(v), undefined, (w) => notes.push(w));
let prevented = false;
p.onKeyDown({ key: "-", preventDefault: () => { prevented = true; } } as any);
p.onChange({ target: { value: "-5000" } } as any);
const afterNegative = { log: [...log], notes: [...notes] };
p.onChange({ target: { value: "5" } } as any);
const afterDigit = { log: [...log], notes: [...notes] };
p.onChange({ target: { value: "" } } as any);
p.onChange({ target: { value: "0" } } as any);
console.log(JSON.stringify({ prevented, afterNegative, afterDigit, log, notes, msg: NEGATIVE_OPENING }));
"""}, "main.ts")
    assert out["prevented"] is True
    # The minus and the pasted negative are both refused, in words, and nothing is set.
    assert out["afterNegative"] == {"log": [], "notes": [out["msg"], out["msg"]]}
    # Typing "-5" leaves "5": the digit is taken but the note stays, so the refused
    # minus is not hidden (round-6 browser walk).
    assert out["afterDigit"] == {"log": ["5"], "notes": [out["msg"], out["msg"]]}
    # Emptying the box clears the note; 0 is taken.
    assert out["log"] == ["5", "", "0"] and out["notes"][-1] == ""
    assert "cannot be negative" in out["msg"]


def test_both_screens_show_the_note_and_the_account_form_starts_blank() -> None:
    assert '  const [balance, setBalance] = useState("");' in ACCOUNT
    assert 'setBalance("0")' not in ACCOUNT
    assert 'if (!was && !balance.trim()) return notify("Enter the opening balance (0 if the account starts empty)");' in ACCOUNT
    assert '<p id="opening-hint" role="alert"' in ACCOUNT
    assert "<Lbl req>Opening Balance</Lbl>" in ACCOUNT
    assert 'if (balanceMoved && Number(balance) < 0) return notify("Opening balance cannot be negative");' in ACCOUNT
    assert "{openingNote && <p role=\"alert\"" in CHART
    assert 'if (d.opening.trim() === "") throw new Error("Enter the opening balance (0 if the account starts empty)");' in CHART


# ---- BUG-324: a broken saved wording is not sent, nor tested as it is --------
TEMPLATES = read(APP / "setup" / "notifications" / "page.tsx")


def test_the_screen_knows_what_the_senders_skip(tmp_path) -> None:
    glued = TEMPLATES[TEMPLATES.index("const GLUED ="):TEMPLATES.index("\n", TEMPLATES.index("const GLUED ="))]
    fn = TEMPLATES[TEMPLATES.index("function arrivesBroken("):]
    fn = fn[:fn.index("\n}\n") + 3]
    cases = ["Ple{school_name}ase pay", "Pay {amount_due", "Dear{student_name}", "Please pay {amount_due}.",
             "Hi {studnet_name}", "– {school_name}", ""]
    out = node(tmp_path, {"main.ts": f"{glued}\n{fn}\nconsole.log(JSON.stringify({json.dumps(cases)}.map(arrivesBroken)));"},
               "main.ts")
    assert out == [True, True, True, False, False, False, False]


def test_the_test_notification_is_filled_in_and_a_broken_one_is_not_sent() -> None:
    send = TEMPLATES[TEMPLATES.index("async function sendTest()"):TEMPLATES.index("const customCount")]
    assert "if (selectedBroken.subject || selectedBroken.body) return flash(" in send
    assert "api.sendTestNotification(fillSample(selectedRow.subject, active.name) || selected.name, fillSample(selectedRow.emailBody, active.name))" in send
    assert "Until it is fixed, parents get Skolar&apos;s built-in wording" in TEMPLATES


# ---- TEST 2 BUG-038: the Country list is A to Z ------------------------------
def test_the_country_list_is_a_to_z_with_other_last(tmp_path) -> None:
    general = read(APP / "setup" / "general" / "page.tsx")
    start = general.index("const COUNTRIES = [")
    expr = general[start:general.index(";", general.index('.concat("Other")', start)) + 1]
    out = node(tmp_path, {"main.ts": f"{expr}\nconsole.log(JSON.stringify(COUNTRIES));"}, "main.ts")
    assert out[-1] == "Other"
    assert out[:-1] == sorted(out[:-1], key=str.lower)
    assert "India" in out and len(out) == len(set(out))
    # The Country box on the page is that list, in that order.
    assert "{COUNTRIES.map((c) => <option key={c}>{c}</option>)}" in general


# ---- TEST 2 BUG-041: Members acts on the membership chosen --------------------
MEMBERS = read(APP / "members" / "page.tsx")


def test_the_row_menu_is_keyed_by_the_membership() -> None:
    assert "const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);" in MEMBERS
    assert "members.find((m) => m.id === menu.id)" in MEMBERS
    assert "m.email === menu.email" not in MEMBERS


def test_change_role_and_disable_access_act_on_the_rows_membership() -> None:
    # The Quick Actions card is gone: Change Role is the row's Edit (role) and
    # Disable Access its menu's Suspend access, each on the membership in that
    # row, so nothing picks a member by name any more.
    assert ">Quick Actions<" not in MEMBERS
    assert "async function changeRole(" not in MEMBERS
    assert "async function disableAccess(" not in MEMBERS
    assert "m.name === name" not in MEMBERS
    for fn, call in (
        ("async function saveEdit(", "id: editing.id,"),
        ("async function toggleSuspend(", "updateMut.mutateAsync({ id: m.id, status: next })"),
    ):
        body = MEMBERS[MEMBERS.index(fn):]
        body = body[:body.index("\n  }\n")]
        assert call in body, fn
    assert "onClick={() => toggleSuspend(menuMember)}" in MEMBERS
    assert '{ name: "role", label: "Role", type: "select", options: roles, defaultValue: editing.role },' in MEMBERS
    # And Edit Member still sends the role only when it changed (round 3).
    assert "...(role !== editing.role ? { role } : {})," in MEMBERS
