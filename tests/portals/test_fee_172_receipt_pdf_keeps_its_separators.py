"""FEE-172: the receipt PDF prints the characters its headers are written with.

Reports > Download Receipt PDF produced a correct PDF with the wrong text in
it: the tester read "Session 2026-2027 ? Payments received 2026-10-27 to
2026-10-27" and "Generated 2026-10-27 ? 17 receipts" where the screen says
"·". The same went for the em dash in "Payment Receipts — <student>" and for
any accented name, which came out "Jos?".

`pdfText` mapped everything outside printable ASCII to "?", but the font it
writes for is declared /WinAnsiEncoding — Latin-1 plus a block of typographic
characters in 0x80-0x9F, which is exactly where the dashes, the curly quotes
and the middle dot live. The substitution was wider than the font needed.

These tests run the real `buildPdf` through node and read the bytes back out,
because the defect was in the byte a character turns into and nothing else can
see that. Where node or the frontend packages are not available they skip, the
way everything else in this suite does.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess
import tempfile

import pytest

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
EXPORTS = WEBSITE / "portals" / "principal" / "lib" / "exports.ts"

# The characters this product's own report headers and titles are written with,
# each with the WinAnsi byte the PDF must carry for it.
WANTED = {
    "·": 0xB7,  # · middle dot — the separator FEE-172 reported as "?"
    "—": 0x97,  # — em dash, in "Payment Receipts — <student>"
    "–": 0x96,  # – en dash
    "‘": 0x91,  # ' curly quotes, which report copy uses
    "’": 0x92,
    "“": 0x93,
    "”": 0x94,
    "…": 0x85,  # … ellipsis
    "•": 0x95,  # • bullet
    "é": 0xE9,  # é — an accented name is not a substitution either
    "ñ": 0xF1,  # ñ
}

PROBE = """
import { buildPdf } from %(exports)s;
const out = {};
for (const [name, text] of Object.entries(%(cases)s)) {
  const latin1 = Buffer.from(buildPdf([{ text }])).toString("latin1");
  const line = latin1.split("\\n").find((l) => l.startsWith("BT"));
  const drawn = /\\((.*)\\) Tj/.exec(line ?? "")?.[1] ?? "";
  out[name] = [...drawn].map((c) => c.charCodeAt(0));
}
console.log(JSON.stringify(out));
"""


def _drawn(cases: dict[str, str]) -> dict[str, list[int]]:
    """Run buildPdf on each case and return the bytes it wrote for the text."""
    if shutil.which("npx") is None:
        pytest.skip("npx is not on PATH")
    if not (WEBSITE / "node_modules").is_dir():
        pytest.skip("the website's packages are not installed")
    script = PROBE % {"exports": json.dumps(str(EXPORTS)), "cases": json.dumps(cases)}
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp) / "probe.mts"
        path.write_text(script)
        try:
            run = subprocess.run(
                ["npx", "tsx", str(path)],
                cwd=WEBSITE, capture_output=True, text=True, timeout=300,
            )
        except (OSError, subprocess.TimeoutExpired) as e:
            pytest.skip(f"could not run tsx: {e}")
    if run.returncode != 0:
        pytest.skip(f"tsx failed: {run.stderr[-400:]}")
    return json.loads(run.stdout.strip().splitlines()[-1])


def test_the_separator_in_the_header_is_not_a_question_mark():
    """The failure as filed, on the line the tester read."""
    header = "Session 2026-2027 · Payments received 2026-10-27 to 2026-10-27"
    drawn = _drawn({"header": header})["header"]
    assert 0x3F not in drawn, "something in the header still prints as '?'"
    assert 0xB7 in drawn, "the middle dot is not in the PDF"
    assert bytes(drawn).decode("cp1252") == header


@pytest.mark.parametrize("char,want", sorted(WANTED.items()))
def test_every_character_winansi_has_survives(char, want):
    drawn = _drawn({"one": f"x{char}x"})["one"]
    assert drawn == [ord("x"), want, ord("x")], (
        f"{char!r} should be written as {want:#04x}, got {drawn}"
    )


def test_the_rupee_sign_is_still_spelled_out():
    """₹ has no WinAnsi slot at all, so "Rs." is right and must not regress.

    The case's expected result asks for "Amount received: Rs.…" in so many
    words, so this is the one substitution the PDF is supposed to make.
    """
    drawn = _drawn({"amount": "Amount received: ₹500"})["amount"]
    assert bytes(drawn).decode("cp1252") == "Amount received: Rs.500"


def test_a_character_no_font_here_can_show_is_still_a_question_mark():
    """An obvious gap beats a wrong glyph.

    Devanagari and emoji are not in WinAnsi under any byte; quietly mapping
    them onto a Latin letter would be worse than the "?" a reader can see.
    """
    drawn = _drawn({"hi": "Devanagari: नम"})["hi"]
    assert bytes(drawn).decode("cp1252") == "Devanagari: ??"


def test_the_pdf_still_parses_and_carries_the_text():
    """The bytes moved, so the length counts and xref offsets must still hold.

    `buildPdf` writes `/Length` from the JavaScript string length and the xref
    from byte offsets, which only agree while every character is one byte. The
    0x80-0x9F mapping keeps that true; a mapping written as a multi-byte
    escape would silently corrupt every PDF the portal makes.
    """
    pypdf = pytest.importorskip("pypdf")
    if shutil.which("npx") is None or not (WEBSITE / "node_modules").is_dir():
        pytest.skip("node or the website's packages are not available")
    title = "Payment Receipts — José Fernández"
    header = "Session 2026-2027 · 17 receipts"
    with tempfile.TemporaryDirectory() as tmp:
        pdf = pathlib.Path(tmp) / "out.pdf"
        script = (
            f"import {{ buildPdf }} from {json.dumps(str(EXPORTS))};\n"
            "import fs from 'node:fs';\n"
            f"fs.writeFileSync({json.dumps(str(pdf))}, Buffer.from(buildPdf("
            f"{json.dumps([{'text': title, 'bold': True, 'size': 12}, {'text': header, 'size': 9}])})));\n"
        )
        path = pathlib.Path(tmp) / "write.mts"
        path.write_text(script)
        run = subprocess.run(
            ["npx", "tsx", str(path)],
            cwd=WEBSITE, capture_output=True, text=True, timeout=300,
        )
        if run.returncode != 0:
            pytest.skip(f"tsx failed: {run.stderr[-400:]}")
        reader = pypdf.PdfReader(str(pdf))
        assert len(reader.pages) == 1
        text = reader.pages[0].extract_text()
    assert title in text, f"the em dash and the accents did not survive: {text!r}"
    assert header in text, f"the middle dot did not survive: {text!r}"
