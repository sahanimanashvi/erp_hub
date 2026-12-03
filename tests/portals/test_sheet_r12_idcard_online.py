"""Bug sheet round 12 (Principal Portal, TEST 3), the rows still not fixed.

BUG-03: the design made in Setup > ID Card Templates (theme, colour, fields,
        orientation) is what ID Card Print previews and prints, and what Search
        Student's bulk print prints; Setup's preview is the shared IdCardView.
BUG-28: every box on Schedule Online Class looks alike - Section is not a grey
        box before a class is picked, and the Teacher picker writes its value
        in the same colour as the selects, without a clear X.
There is no JS test runner in this frontend, so these read the source.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
PORTALS = WEB / "portals"
CARD = ERP / "packages" / "shared-ui" / "src" / "id-card.tsx"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_bug_03_saved_orientation_becomes_card_options() -> None:
    src = read(CARD)
    assert "export function savedIdCardOptions(saved?: { orientation?: string } | null): IdCardOptions {" in src
    assert 'return { orientation: saved?.orientation === "Landscape" ? "horizontal" : "vertical" };' in src


def test_bug_03_setup_preview_is_the_shared_card() -> None:
    src = read(APP / "setup" / "id-cards" / "page.tsx")
    assert 'import { IdCardView, resolveIdTemplate, savedIdCardOptions, type IdCardData } from "@skolar/ui";' in src
    assert "const previewTemplate = resolveIdTemplate({ theme, accent, customHex, fields: order });" in src
    assert "const previewOptions = savedIdCardOptions({ orientation });" in src
    assert "<IdCardView template={previewTemplate} data={previewData} side={side} options={previewOptions} />" in src
    # Its own hand-drawn copy of every template is gone.
    for gone in ("function ShieldLogo", "function FakeQR", "function FakeBarcode", "FULL_TEMPLATES", 'theme === "band" && ('):
        assert gone not in src, gone
    # The design saved is the one previewed.
    assert "doc: { theme, accent, customHex, orientation, cardSize, fields: order }" in src


def test_bug_03_id_print_starts_on_the_saved_design() -> None:
    src = read(APP / "students" / "id-print" / "page.tsx")
    assert 'const [template, setTemplate] = useState<TemplatePick>("saved");' in src
    assert 'key: "saved", label: hasSaved ? "Saved design" : "Default design", template: resolveIdTemplate(hasSaved ? savedDoc : null)' in src
    # The saved orientation is the starting choice; picking one here overrides it.
    assert "const [orientationPick, setOrientation] = useState<Orientation | null>(null);" in src
    assert 'const savedOrientation = savedIdCardOptions(hasSaved ? savedDoc : null).orientation ?? "vertical";' in src
    assert "const orientation: Orientation = orientationPick ?? savedOrientation;" in src
    # Tiles and print sheet draw the same picked template with the same options.
    assert "{tiles.map((tile) => {" in src
    assert "template={tile.template}" in src
    assert "const idTemplate = picked.template;" in src
    modal = src.split("<PrintIdCardsModal", 1)[1].split("/>", 1)[0]
    assert "template={idTemplate}" in modal and "options={cardOptions}" in modal
    assert 'href="/setup/id-cards"' in src


def test_bug_03_tile_preview_and_print_say_the_same() -> None:
    src = read(APP / "students" / "id-print" / "page.tsx")
    assert 'role: "student", brand: "Skolar Bot", schoolName, tagline: "",' in src
    assert 'brand: "Skolar AI"' not in src
    assert 'tagline: "Learn • Grow • Achieve"' not in src


def test_bug_03_search_student_bulk_print_keeps_the_orientation() -> None:
    src = read(APP / "students" / "page.tsx")
    assert "const idOptions = useMemo(() => savedIdCardOptions(templateQ.data?.value as { orientation?: string } | null), [templateQ.data]);" in src
    modal = src.split("<PrintIdCardsModal", 1)[1].split("/>", 1)[0]
    assert "options={idOptions}" in modal


def test_bug_28_every_box_looks_alike() -> None:
    src = read(APP / "online-class" / "add" / "page.tsx")
    assert "border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800" in src
    assert "disabled:bg-slate-50" not in src
    assert "disabled:cursor-not-allowed disabled:opacity-100" in src
    assert '"Select a class first"' in src and '"Pick a class first"' not in src
    picker = src.split("<SearchSelect", 1)[1].split("/>", 1)[0]
    assert 'valueClassName="text-slate-800"' in picker
    assert "clearable={false}" in picker
    # Edit opens the same fields in a modal, so it matches too.
    assert src.count("<ClassFields form={form} set={set} lists={lists} />") == 2


def test_bug_28_search_select_default_is_unchanged() -> None:
    src = read(PORTALS / "principal" / "components" / "SearchSelect.tsx")
    assert 'valueClassName = "text-ink-800",' in src
    assert '${selected ? valueClassName : "text-slate-400"}' in src
