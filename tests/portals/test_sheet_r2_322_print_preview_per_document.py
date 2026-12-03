"""Principal BUG-322 (re-test): Setup > Print Header / Footer, "Preview for".

The tester saw Certificate and Fee Receipt show the same placeholder body. Each
document now draws its own realistic body (a bonafide certificate's wording, a
report card's marks table, a receipt's fee heads and total, a letter's
reference and subject) under the school's real header and footer, with the
school's own name and a line saying the student and figures are a sample. The
document can be switched right above the preview, not only under Print Options.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "setup" / "print" / "page.tsx").read_text(encoding="utf-8")
BODY = PAGE[PAGE.index("function SampleBody("):PAGE.index("export default function PrintHeaderFooterPage()")]


def _branch(kind: str) -> str:
    start = BODY.index(f'data-sample-kind="{kind}"')
    nxt = [i for i in (BODY.find("data-sample-kind=", start + 1),) if i != -1]
    return BODY[start:nxt[0]] if nxt else BODY[start:]


def test_every_document_has_its_own_body() -> None:
    kinds = re.search(r"const PREVIEW_KINDS = \[([^\]]+)\] as const;", PAGE)
    assert kinds, "the preview kinds are one list"
    names = re.findall(r'"([^"]+)"', kinds.group(1))
    assert names == ["Certificate", "Report Card", "Fee Receipt", "Letter"]
    bodies = {k: _branch(k) for k in names}
    assert len(set(bodies.values())) == 4, "no two documents share a body"
    assert "Bonafide Certificate" in bodies["Certificate"]
    assert "Progress Report" in bodies["Report Card"] and "Obtained" in bodies["Report Card"]
    assert "Fee head" in bodies["Fee Receipt"] and "Total paid" in bodies["Fee Receipt"] and "Amount in words" in bodies["Fee Receipt"]
    assert "Subject: Parent-teacher meeting" in bodies["Letter"] and "Dear Parent" in bodies["Letter"]


def test_no_placeholder_bars_or_dashes_are_left() -> None:
    assert "bg-slate-100\" style={{ width" not in BODY
    assert "— / 100" not in BODY and "Receipt No. —" not in BODY and "Date: —" not in BODY


def test_the_body_uses_the_school_and_says_it_is_a_sample() -> None:
    assert "{school}" in _branch("Certificate") and "For {school}" in _branch("Letter")
    assert "data-sample-tag" in BODY and "example student and figures" in BODY
    assert "<SampleBody key={previewFor} kind={previewFor} schoolName={schoolName} code={logoLabel || code} />" in PAGE


def test_the_figures_add_up() -> None:
    report = BODY[BODY.index('if (kind === "Report Card")'):BODY.index('if (kind === "Fee Receipt")')]
    receipt = BODY[BODY.index('if (kind === "Fee Receipt")'):BODY.index('data-sample-kind="Letter"')]
    marks = [int(x) for x in re.findall(r'\["[A-Za-z ]+", (\d+), "[A-Z]\d"\]', report)]
    assert marks == [86, 78, 92, 88, 81]
    heads = [int(x) for x in re.findall(r'\["[^"]+", (\d+)\]', receipt)]
    assert sum(heads) == 17300 and "Seventeen Thousand Three Hundred" in _branch("Fee Receipt")


def test_the_document_switches_beside_the_preview_and_under_print_options() -> None:
    assert 'role="tablist" aria-label="Preview for"' in PAGE
    assert "PREVIEW_KINDS.map((k) =>" in PAGE and "onClick={() => setPreviewFor(k)}" in PAGE
    assert "<Select value={previewFor} onChange={setPreviewFor} options={[...PREVIEW_KINDS]} />" in PAGE


def test_the_page_exports_only_its_component() -> None:
    # A Next.js page may not export anything else.
    assert not re.search(r"^export (const|function) (?!default)", PAGE, re.M)
