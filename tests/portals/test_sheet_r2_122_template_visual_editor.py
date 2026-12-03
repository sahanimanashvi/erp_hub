"""Principal BUG-122 (re-test): Document Templates is edited like a word
processor - type, bold, align, add the logo, Insert field buttons (Student
Name, DOB, Class) instead of typing {{student.name}}, a live preview beside it
- with the HTML only under an Advanced (code) option for developers.

The page was a code textarea, a {{path}} list and a preview underneath. What
is saved must still be the same HTML with the same {{placeholders}} the server
renders, so the editor converts on the way in and back on the way out."""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "setup" / "document-templates" / "page.tsx").read_text(encoding="utf-8")
EDITOR = (WEB / "portals" / "principal" / "components" / "TemplateEditor.tsx").read_text(encoding="utf-8")
DEFAULTS = (ERP / "backend" / "erp-service" / "app" / "doc_defaults.py").read_text(encoding="utf-8")
VARIABLES = (ERP / "libs" / "py-common" / "skolar_common" / "doc_variables.py").read_text(encoding="utf-8")


def test_the_visual_editor_is_the_default_and_code_is_advanced() -> None:
    assert "const [advanced, setAdvanced] = useState(false);" in PAGE
    assert "<VisualTemplateEditor" in PAGE
    # The code textarea and the {{path}} list appear only in the advanced branch.
    adv = PAGE[PAGE.index(") : advanced ? ("):PAGE.index("<VisualTemplateEditor")]
    assert 'data-testid="code-editor"' in adv and "{`{{${v.path}}}`}" in adv
    assert PAGE.count('data-testid="code-editor"') == 1
    assert PAGE.count("{`{{${v.path}}}`}") == 1
    # CSS is a developer's tool too.
    css = PAGE.index("Extra styles (CSS)")
    assert "{advanced && (" in PAGE[css - 400:css]


def test_toolbar_has_text_bold_align_and_logo() -> None:
    for cmd in ('exec("bold")', 'exec("italic")', 'exec("underline")', 'exec("justifyLeft")',
                'exec("justifyCenter")', 'exec("justifyRight")', 'exec("insertUnorderedList")', 'exec("formatBlock"'):
        assert cmd in EDITOR, cmd
    assert "Add logo" in EDITOR and 'usable.find((v) => v.path === "school.logo_url")' in EDITOR
    assert "contentEditable" in EDITOR


def test_insert_field_buttons_are_the_fields_by_name() -> None:
    common = re.search(r"COMMON_FIELDS = \[(.*?)\]", EDITOR, re.S).group(1)
    for path in ("student.name", "student.dob", "student.class"):
        assert f'"{path}"' in common
        # Each is a real variable the server fills in.
        assert f'Variable("{path}"' in VARIABLES
    assert "Insert field:" in EDITOR and "{v.label}" in EDITOR
    assert "More fields" in EDITOR


def test_what_is_saved_is_the_same_html_with_placeholders() -> None:
    # Chips, image placeholders and protected blocks all turn back into {{...}}.
    ser = EDITOR[EDITOR.index("export function serializeEditor"):EDITOR.index("export type Loaded")]
    assert "`{{${s.getAttribute(\"data-var\") ?? \"\"}}}`" in ser
    assert 'img.setAttribute("src", img.getAttribute("data-tpl-src") ?? "")' in ser
    assert "c.data.slice(MARK.length)" in ser
    # The built-in layouts put {{#if}} between table rows; those have to survive.
    assert "{{#if student.father_name}}<tr>" in DEFAULTS
    assert '"TR"' in EDITOR and "protectTokens(html)" in EDITOR


def test_a_layout_that_would_not_round_trip_is_never_opened_visually() -> None:
    load = EDITOR[EDITOR.index("export function loadForEditor"):EDITOR.index("const EDITOR_CSS")]
    assert "templateTokens(serializeEditor(body)).join" in load and "templateTokens(html).join" in load
    assert "unsafeReason(body)" in load
    assert "/^on/i.test(a.name)" in EDITOR


def test_the_live_preview_sits_beside_the_editor() -> None:
    grid = PAGE[PAGE.index('data-testid="editor-and-preview"') - 80:]
    assert 'className="mt-4 grid gap-4 xl:grid-cols-2"' in grid[:200]
    assert grid.index("<VisualTemplateEditor") < grid.index('data-testid="live-preview"')
    assert "const settledDraft = useSettled(draft);" in PAGE


def test_templates_are_tiles_and_parts_have_plain_names() -> None:
    assert 'data-testid="template-tiles"' in PAGE
    for label in ('"Main text"', '"Header"', '"Footer"', '"Page setup"'):
        assert f"label: {label}" in PAGE
