"""SAI-020: the AI Tutor's answer is shown formatted - headings and bold rendered, and
its LaTeX maths as plain fractions - not as raw Markdown and backslashes."""

from __future__ import annotations

import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = (WEB / "app" / "(student)" / "student" / "(app)" / "tutor" / "page.tsx").read_text(encoding="utf-8")
UI = ERP / "packages" / "shared-ui" / "src"
MATH = UI / "math-text.ts"
RENDERER = (UI / "chat-widget.tsx").read_text(encoding="utf-8")

ANSWER = r"""## Step 3: Add the Fractions
$$\frac{6}{8} + \frac{1}{8} = \frac{6+1}{8} = \frac{7}{8}$$
So $\frac{3}{4} = \frac{6}{8}$ and the answer is \boxed{\frac{7}{8}}. It costs ₹5 and $3 today."""


def test_ai_answers_go_through_the_markdown_renderer() -> None:
    assert '<ChatMarkdown text={m.text} />' in PAGE
    # The renderer turns the maths into plain text itself (TAI-027 moved it there).
    assert "plainMath(text)" in RENDERER


def _plain(text: str) -> str:
    script = (
        f"import {{ plainMath }} from {str(MATH)!r};"
        "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(plainMath(s)));"
    )
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
        input=text, capture_output=True, text=True, check=True,
    )
    return out.stdout


@pytest.mark.skipif(shutil.which("node") is None, reason="needs node 22")
def test_latex_becomes_plain_fractions() -> None:
    out = _plain(ANSWER)
    assert "6/8 + 1/8 = (6+1)/8 = 7/8" in out
    assert "So 3/4 = 6/8 and the answer is 7/8." in out
    assert "\\" not in out and "$$" not in out
    # A dollar in a sentence is not maths.
    assert "₹5 and $3 today." in out
    # Markdown is left for the renderer.
    assert out.startswith("## Step 3: Add the Fractions")
