"""Principal bug sheet, round 7: TEST 2 BUG-007, Aadhaar at admission.

"Require Aadhaar at admission" is a per-school setting on Admission Settings
(admission_settings.require_aadhaar), ON unless the school turns it off. While
it is on, Start Admission and Students > Add Student show a red * on the
student's, father's and mother's Aadhaar boxes and refuse to save without a
valid number in each, the message under the box. Bulk imports say
``source: "import"`` so the API does not block them. The API side is
backend/erp-service/tests/test_sheet_r7_aadhaar_required.py.
"""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
PORTAL = WEB / "portals" / "principal"


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


LIB = _read(PORTAL / "lib" / "aadhaar.ts")
SETTINGS = _read(APP / "setup" / "admission" / "page.tsx")
START = _read(APP / "admissions" / "start" / "page.tsx")
STUDENTS = _read(APP / "students" / "page.tsx")
UPLOAD = _read(APP / "students" / "upload" / "page.tsx")
SHEET = _read(PORTAL / "lib" / "student-sheet.ts")
ENDPOINTS = _read(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
SUPER = WEB / "app" / "(super-admin)" / "super-admin" / "(app)"


def test_the_setting_is_on_admission_settings_and_on_by_default() -> None:
    assert 'import { REQUIRE_AADHAAR_KEY, requiresAadhaar } from "@principal/lib/aadhaar";' in SETTINGS
    assert "const [requireAadhaar, setRequireAadhaar] = useState(true);" in SETTINGS
    assert "setRequireAadhaar(requiresAadhaar(v));" in SETTINGS
    assert "[REQUIRE_AADHAAR_KEY]: requireAadhaar }" in SETTINGS
    assert "Require Aadhaar at admission" in SETTINGS
    assert 'data-testid="require-aadhaar"' in SETTINGS
    assert 'export const REQUIRE_AADHAAR_KEY = "require_aadhaar";' in LIB


def test_start_admission_marks_and_checks_all_three() -> None:
    assert "const requireAadhaar = useRequireAadhaar();" in START
    for label, key, box in (("Aadhar Number", "aadhar", "studentAadhaar"),
                            ("Father's Aadhar Number", "fatherAadhar", "fatherAadhar"),
                            ("Mother's Aadhar Number", "motherAadhar", "motherAadhar")):
        assert (f'<AadhaarBox label="{label}" id="aadhaar-{box}" required={{requireAadhaar}} value={{f.{key}}} '
                f'onChange={{(x) => set("{key}", x)}} error={{aadhaarErr.{box}}} />') in START
    # The red * and the message under the box.
    box = START[START.index("function AadhaarBox("):START.index("function Sel(")]
    assert "<Lbl req={required}>{label}</Lbl>" in box
    assert '{error && <p className="mt-1 text-xs font-semibold text-red-600" role="alert">{error}</p>}' in box
    # Checked before anything is saved, and the API's own refusals land on the boxes too.
    submit = START[START.index("function submit("):]
    assert submit.index("aadhaarErrors({ studentAadhaar: f.aadhar") < submit.index("save.mutate(buildPayload());")
    assert "setAadhaarErr(aadhaarErrorsFrom(e));" in START


def test_add_student_marks_and_checks_all_three() -> None:
    modal = STUDENTS[STUDENTS.index("function AddStudentModal("):]
    assert "const requireAadhaar = useRequireAadhaar();" in modal
    assert '<Fld label="Aadhaar / ID No." req={requireAadhaar} full>{aadhaarInput("studentAadhaar", "aadhaar")}</Fld>' in modal
    assert '<Fld label="Father\'s Aadhaar" req={requireAadhaar}>{aadhaarInput("fatherAadhar", "fatherAadhar")}</Fld>' in modal
    assert '<Fld label="Mother\'s Aadhaar" req={requireAadhaar}>{aadhaarInput("motherAadhar", "motherAadhar")}</Fld>' in modal
    # An edit is judged only on the numbers it changes, as the API does.
    assert "!isEdit || cleanAadhaar(f[k]) !== cleanAadhaar(opened[k])" in modal
    assert "if (first) return fail(bad[first[0]]!, first[1]);" in modal
    # The parents' numbers are saved and read back.
    payload = STUDENTS[STUDENTS.index("function toStudentPayload("):STUDENTS.index("function changedStudentPayload(")]
    assert "fatherAadhar: f.fatherAadhar, motherAadhar: f.motherAadhar," in payload
    assert 'fatherAadhar: p.fatherAadhar ?? "", motherAadhar: p.motherAadhar ?? "",' in STUDENTS


def test_the_upload_sheet_keeps_the_form_fields_and_is_not_blocked() -> None:
    # The two new form fields are sheet columns too, last so older sheets line up.
    headers = re.findall(r'header: "([^"]+)"', SHEET)
    assert headers[-2:] == ["Father's Aadhaar", "Mother's Aadhaar"]
    assert "fatherAadhar: f.fatherAadhar, motherAadhar: f.motherAadhar," in SHEET
    # Imports are sent as imports, so the setting does not block them.
    assert 'await api.createStudent(body, { source: "import" });' in UPLOAD
    # (Search Student's paste dialog is gone: its Import Students opens Bulk Import.)
    assert 'await api.createStudent(body, { source: "import" }); n++;' not in STUDENTS
    assert '}, { source: "import" });' in _read(SUPER / "import" / "lib.ts")
    assert '}, { source: "platform" }),' in _read(SUPER / "students" / "page.tsx")
    assert 'createStudent: (body: Record<string, unknown>, opts?: { source?: "import" | "platform" }) =>' in ENDPOINTS
    assert "`/api/erp/students${opts?.source ? `?source=${opts.source}` : \"\"}`" in ENDPOINTS


def test_the_rule_runs(tmp_path: pathlib.Path) -> None:
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    lib = LIB.replace('import { useQuery } from "@tanstack/react-query";', "const useQuery = (_: unknown) => ({ data: undefined as any });")
    lib = lib.replace('import { api } from "@skolar/api";', "const api = { getSetting: (_: string) => null };")
    lib = lib.replace(
        'import { customFieldErrors } from "@skolar/ui";',
        "const customFieldErrors = (e: any): Record<string, string> => Object.fromEntries((e?.error?.details?.errors ?? []).map((x: any) => [x.field, x.message]));",
    )
    (tmp_path / "aadhaar.ts").write_text(lib, encoding="utf-8")
    (tmp_path / "main.ts").write_text("""
import { aadhaarErrors, aadhaarErrorsFrom, aadhaarProblem, requiresAadhaar } from "./aadhaar.ts";
console.log(JSON.stringify({
  on: [requiresAadhaar(undefined), requiresAadhaar({}), requiresAadhaar({ require_aadhaar: true }), requiresAadhaar({ require_aadhaar: false })],
  ok: aadhaarProblem("2345 6789-0123", "Student's"),
  blank: aadhaarProblem("  ", "Student's"),
  short: aadhaarProblem("12345", "Father's"),
  leadingOne: aadhaarProblem("123456789012", "Mother's"),
  all: aadhaarErrors({ studentAadhaar: "", fatherAadhar: "345678901234", motherAadhar: "9" }),
  only: aadhaarErrors({ studentAadhaar: "", fatherAadhar: "", motherAadhar: "9" }, ["motherAadhar"]),
  api: aadhaarErrorsFrom({ error: { details: { errors: [
    { field: "fatherAadhar", message: "Father's Aadhaar number is required." },
    { field: "house", message: "House is required" },
  ] } } }),
}));
""", encoding="utf-8")
    run = subprocess.run([node, "--experimental-strip-types", "--no-warnings", str(tmp_path / "main.ts")],
                         capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stderr
    out = json.loads(run.stdout)
    assert out["on"] == [True, True, True, False]
    assert out["ok"] is None
    # The same words as the API (erp-service app/aadhaar_rule.py).
    assert out["blank"] == "Student's Aadhaar number is required."
    assert out["short"] == "Father's Aadhaar number must be 12 digits and cannot start with 0 or 1."
    assert out["leadingOne"] == "Mother's Aadhaar number must be 12 digits and cannot start with 0 or 1."
    assert out["all"] == {"studentAadhaar": "Student's Aadhaar number is required.",
                          "motherAadhar": "Mother's Aadhaar number must be 12 digits and cannot start with 0 or 1."}
    assert out["only"] == {"motherAadhar": "Mother's Aadhaar number must be 12 digits and cannot start with 0 or 1."}
    assert out["api"] == {"fatherAadhar": "Father's Aadhaar number is required."}


def test_the_form_and_the_api_use_the_same_words() -> None:
    rule = _read(ERP / "backend" / "erp-service" / "app" / "aadhaar_rule.py")
    assert 'return f"{who} Aadhaar number is required."' in rule
    assert 'return f"{who} Aadhaar number must be 12 digits and cannot start with 0 or 1."' in rule
    assert "return `${who} Aadhaar number is required.`;" in LIB
    assert "return `${who} Aadhaar number must be 12 digits and cannot start with 0 or 1.`;" in LIB
    assert 'STUDENT = ("studentAadhaar", ("aadhar", "aadhaar"), "Student\'s")' in rule
