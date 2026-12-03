"""TAI-027: the teacher's AI Assistant shows the fractions in its answer as 18/24, not
as the model's raw LaTeX "\\( \\frac{18}{24} \\)", and a numbered list the model wrote
as "1. - Simplify…" has no stray dash.

The maths conversion used to live on the student tutor page only (SAI-020), so every
other bubble printed the LaTeX. It now runs inside the shared chat renderer
(ChatMarkdown), which this test renders for real."""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
UI = ERP / "packages" / "shared-ui"
PAGE = (
    ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "ai" / "assistant" / "page.tsx"
).read_text(encoding="utf-8")

# The answer the tester got on 2 Nov, as T1's conversation stored it.
ANSWER = r"""Here are three exit-ticket questions on fractions:

1. - Simplify the fraction \( \frac{18}{24} \) and explain your process.
2. - How do you convert the fraction \( \frac{3}{4} \) into a decimal?
3. - Compare the fractions \( \frac{5}{8} \) and \( \frac{3}{5} \). Which one is larger and why?"""

# Transpile the bubble with the workspace's TypeScript and render it with React.
RENDER = r"""
const ts = require("typescript");
const fs = require("fs"), path = require("path"), os = require("os");
const [ui, text] = process.argv.slice(1);
const out = fs.mkdtempSync(path.join(os.tmpdir(), "tai027-"));
fs.mkdirSync(path.join(out, "lib"));
for (const f of ["chat-widget.tsx", "math-text.ts", "lib/cn.ts"]) {
  const js = ts.transpileModule(fs.readFileSync(path.join(ui, "src", f), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  fs.writeFileSync(path.join(out, f.replace(/\.tsx?$/, ".js")), js);
}
// Packages resolve as if imported from shared-ui itself, where pnpm installed them.
const Module = require("module");
const pkg = path.join(ui, "package.json");
const asUi = Object.assign(new Module(pkg), { filename: pkg, paths: Module._nodeModulePaths(ui) });
const resolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, ...rest) {
  const bare = !req.startsWith(".") && !path.isAbsolute(req) && !req.startsWith("node:");
  return resolve.call(this, req, bare ? asUi : parent, ...rest);
};
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { Markdown } = require(path.join(out, "chat-widget.js"));
process.stdout.write(renderToStaticMarkup(createElement(Markdown, { text })));
fs.rmSync(out, { recursive: true, force: true });
"""


def _render(text: str) -> str:
    out = subprocess.run(
        ["node", "-e", RENDER, str(UI), text],
        cwd=UI, capture_output=True, text=True, check=True,
    )
    return out.stdout


def _can_render() -> bool:
    if shutil.which("node") is None:
        return False
    probe = subprocess.run(
        ["node", "-e", f"for (const m of {json.dumps(['typescript', 'react', 'react-dom/server', 'clsx', 'tailwind-merge', 'lucide-react'])}) require.resolve(m)"],
        cwd=UI, capture_output=True,
    )
    return probe.returncode == 0


def test_assistant_answers_go_through_the_markdown_renderer() -> None:
    assert "<ChatMarkdown text={t.content} />" in PAGE


@pytest.mark.skipif(not _can_render(), reason="needs node and the ERP_SMS packages installed")
def test_fractions_render_as_fractions() -> None:
    html = _render(ANSWER)
    assert "Simplify the fraction 18/24 and explain your process." in html
    assert "convert the fraction 3/4 into a decimal?" in html
    assert "Compare the fractions 5/8 and 3/5." in html
    assert "\\" not in html and "{18}" not in html


@pytest.mark.skipif(not _can_render(), reason="needs node and the ERP_SMS packages installed")
def test_doubled_list_markers_leave_no_dash() -> None:
    html = _render(ANSWER)
    assert html.count("<li") == 3
    assert ">- " not in html
    # Bold at the start of a numbered item is still bold, not eaten as a marker.
    assert '<strong class="font-bold' in _render("1. **12 absent** today")
