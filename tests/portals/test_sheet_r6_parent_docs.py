"""Bug sheet round 6: the portal side of the rows that were still open on main.

* Parent BUG-105 / BUG-109: a certificate issued under the school's earlier
  name says so beside the family's copy (parent and student portals), and the
  invoice labels the GST legal name as the registration's own field.
* Parent BUG-112: the School Leaving form sends "qualified for higher classes",
  and the principal's Issue TC opens that form instead of the quick wizard,
  which could not send the leaving details and was refused every time.
* Teacher BUG-005 ("universal on every portal"): no principal class picker
  re-sorts classes by `level`, which is 0 unless typed and then sorted
  "Class 10" before "Class 2", or put Nursery / LKG / UKG after Class 12.

There is no JS test runner in this frontend, so these read the source.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PRINCIPAL = WEB / "app" / "(principal)" / "app" / "(app)"


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_bug_105_family_copy_says_when_the_school_was_renamed() -> None:
    for portal in ("parent", "student"):
        src = _read(WEB / "portals" / portal / "components" / "CertificatePreview.tsx")
        assert "copyQ.data?.current_school && copyQ.data.issued_school" in src, portal
        assert "was issued when the school was called" in src, portal
    types = _read(ERP / "packages" / "shared-api" / "src" / "types.ts")
    block = types[types.index("export interface CertificateCopy"):]
    block = block[: block.index("}")]
    assert "issued_school?" in block and "current_school?" in block


def test_bug_105_invoice_labels_the_gst_legal_name() -> None:
    src = _read(ERP / "packages" / "shared-ui" / "src" / "invoice-document.tsx")
    assert "Registered as {d.school.legal_name}" not in src
    assert "Legal name on the GST registration: {d.school.legal_name}" in src
    # The school's own name still heads the bill.
    assert "{d.school.name || d.school.legal_name}" in src


def test_bug_112_school_leaving_form_sends_whether_the_class_was_passed() -> None:
    form = _read(WEB / "portals" / "principal" / "components" / "CertificateForm.tsx")
    assert "values.qualifiedHigher" in form and "qualified }" in form
    page = _read(PRINCIPAL / "certificate" / "school-leaving" / "page.tsx")
    assert 'key: "qualifiedHigher"' in page
    api = _read(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert 'qualified?: "Yes" | "No"' in api


def test_bug_112_issue_tc_opens_the_school_leaving_form() -> None:
    src = _read(PRINCIPAL / "certificates" / "page.tsx")
    # Issue TC is a button at the top now (the Quick Actions card is gone).
    assert ">Quick Actions<" not in src
    assert '<Link data-feedback="off" href="/certificate/school-leaving" ' in src
    assert '<FilePlus2 className="h-4 w-4" /> Issue TC</Link>' in src
    assert 'const LEAVING_FORM_ONLY = new Set<CertType>(["transfer", "migration"]);' in src
    assert "typeOptions={Object.values(TYPE_LABEL)}" not in src
    assert "filter((t) => !LEAVING_FORM_ONLY.has(t))" in src


LEVEL_SORT = re.compile(r"\.sort\(\(a, b\) => \(?a\.level")


def test_teacher_005_no_principal_class_picker_sorts_by_level() -> None:
    hits = []
    paths = [*PRINCIPAL.rglob("*.tsx"), *(WEB / "portals" / "principal").rglob("*.ts*")]
    for path in paths:
        for m in LEVEL_SORT.finditer(_read(path)):
            hits.append(f"{path.relative_to(WEB)}: {m.group(0)}")
    assert not hits, hits


def test_teacher_005_class_filters_rank_by_teaching_order() -> None:
    for page in ("certificates", "admissions"):
        src = _read(PRINCIPAL / page / "page.tsx")
        assert "m.set(c.name, c.level)" not in src, page
        assert ".sort(compareClasses).forEach((c, i)" in src, page
