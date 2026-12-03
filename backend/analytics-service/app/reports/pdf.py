"""A genuine PDF of a generated report, with the standard library only.

The report pages offer Excel and Print / PDF, but a schedule could only mail a
CSV or a workbook (Principal BUG-185). This writes the same report the page
shows as a small, real PDF: the title, when it was generated, the filters, the
summary figures and the table, on as many A4 sheets as the table needs
(landscape when the table is wide). Text is Helvetica in /WinAnsiEncoding, like
the portal's own PDF writer (portals/principal/lib/exports.ts): "₹" has no
WinAnsi slot and is written "Rs.", anything else unrepresentable is "?".
"""

from __future__ import annotations

from datetime import datetime

from app.reports.scheduling import SCHOOL_TZ

MIME = "application/pdf"

# Typographic characters WinAnsi has in 0x80-0x9F, keyed by code point.
_WINANSI_EXTRA = {
    "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86,
    "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8A, "‹": 0x8B, "Œ": 0x8C,
    "Ž": 0x8E, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95,
    "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9A, "›": 0x9B,
    "œ": 0x9C, "ž": 0x9E, "Ÿ": 0x9F,
}

# Helvetica's average glyph width is about half the font size; used to fit text
# to a column without font metrics.
_CHAR_W = 0.5


def _bytes(s: str) -> bytes:
    """One line of text as WinAnsi bytes, escaped for a PDF string."""
    s = s.replace("₹", "Rs.").replace(" ", " ").replace("­", "")
    out = bytearray()
    for ch in s:
        o = ord(ch)
        if ch in _WINANSI_EXTRA:
            out.append(_WINANSI_EXTRA[ch])
        elif 0x20 <= o <= 0x7E or 0xA1 <= o <= 0xFF:
            if ch in "\\()":
                out.append(0x5C)
            out.append(o)
        else:
            out.append(0x3F)  # "?"
    return bytes(out)


def _text(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        return f"{v:g}"
    if isinstance(v, (dict, list)):
        return ""
    return str(v)


def _fit(s: str, width_pt: float, size: float) -> str:
    room = max(1, int(width_pt / (size * _CHAR_W)))
    return s if len(s) <= room else s[: max(1, room - 1)] + "…"


def _when(iso: str | None) -> str:
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        # The school's clock, as the page shows it.
        return d.astimezone(SCHOOL_TZ).strftime("%d %b %Y, %H:%M") if d.tzinfo else d.strftime("%d %b %Y, %H:%M")
    except (TypeError, ValueError):
        return ""


def build(report: dict, *, school_name: str = "") -> bytes:
    """The report as PDF bytes."""
    cols = [c for c in report.get("columns", []) if isinstance(c, dict)]
    rows = report.get("rows", []) or []
    wide = len(cols) > 6
    W, H = (841.89, 595.28) if wide else (595.28, 841.89)
    M = 36.0
    pages: list[list[bytes]] = []
    ops: list[bytes] = []
    y = H - M

    def new_page() -> None:
        nonlocal ops, y
        if ops:
            pages.append(ops)
        ops = []
        y = H - M

    def line(s: str, *, size: float = 9, bold: bool = False, x: float = M, gap: float = 3) -> None:
        nonlocal y
        if y - size < M:
            new_page()
        y -= size
        ops.append(b"BT /%s %.1f Tf %.2f %.2f Td (%s) Tj ET" % (b"F2" if bold else b"F1", size, x, y, _bytes(s)))
        y -= gap

    def rule() -> None:
        nonlocal y
        ops.append(b"0.8 G 0.5 w %.2f %.2f m %.2f %.2f l S 0 G" % (M, y, W - M, y))
        y -= 4

    if school_name:
        line(school_name, size=10, bold=True, gap=2)
    line(report.get("title") or "Report", size=15, bold=True, gap=4)
    when = _when(report.get("generatedAt"))
    meta = " · ".join(x for x in (report.get("categoryLabel") or "", f"Generated {when}" if when else "") if x)
    if meta:
        line(meta, size=8.5, gap=2)
    applied = {k: v for k, v in (report.get("filtersApplied") or {}).items() if v not in (None, "")}
    line("Filters: " + (", ".join(f"{k.replace('_id', '').replace('_', ' ')}: {v}" for k, v in applied.items()) if applied else "none"),
         size=8.5, gap=6)
    rule()

    summary = [c for c in report.get("summary", []) if isinstance(c, dict)]
    if summary:
        line("Summary", size=10, bold=True, gap=4)
        per_row = 4 if wide else 3
        cell_w = (W - 2 * M) / per_row
        for i in range(0, len(summary), per_row):
            chunk = summary[i:i + per_row]
            if y - 26 < M:
                new_page()
            top = y
            for j, c in enumerate(chunk):
                x = M + j * cell_w
                ops.append(b"BT /F1 7.5 Tf %.2f %.2f Td (%s) Tj ET" % (x, top - 8, _bytes(_fit(_text(c.get("label")), cell_w - 6, 7.5))))
                ops.append(b"BT /F2 11 Tf %.2f %.2f Td (%s) Tj ET" % (x, top - 21, _bytes(_fit(_text(c.get("value")), cell_w - 6, 11))))
                if c.get("note"):
                    ops.append(b"BT /F1 6.5 Tf %.2f %.2f Td (%s) Tj ET" % (x, top - 29, _bytes(_fit(_text(c.get("note")), cell_w - 6, 6.5))))
            y = top - 34
        y -= 4
        rule()

    if cols:
        line(f"Table ({len(rows)} row{'' if len(rows) == 1 else 's'})", size=10, bold=True, gap=4)
        # Widths from the longest text in each column, within the sheet.
        longest = [max([len(_text(c.get("header")))] + [len(_text(r.get(c.get("key")))) for r in rows[:200] if isinstance(r, dict)])
                   for c in cols]
        weights = [min(max(n, 4), 40) for n in longest]
        avail = W - 2 * M
        widths = [avail * w / sum(weights) for w in weights]
        size = 7.5 if wide or len(cols) > 4 else 8.5

        def table_row(cells: list[str], bold: bool) -> None:
            nonlocal y
            if y - size - 3 < M:
                new_page()
                table_row([_text(c.get("header")) for c in cols], True)
            y -= size
            x = M
            for i, s in enumerate(cells):
                col = cols[i]
                txt = _fit(s, widths[i] - 4, size)
                tx = x
                if col.get("align") == "right":
                    tx = x + widths[i] - 4 - len(txt) * size * _CHAR_W
                ops.append(b"BT /%s %.1f Tf %.2f %.2f Td (%s) Tj ET" % (b"F2" if bold else b"F1", size, max(x, tx), y, _bytes(txt)))
                x += widths[i]
            y -= 3
            if bold:
                ops.append(b"0.6 G 0.5 w %.2f %.2f m %.2f %.2f l S 0 G" % (M, y + 1, W - M, y + 1))
                y -= 2

        table_row([_text(c.get("header")) for c in cols], True)
        for r in rows:
            if isinstance(r, dict):
                table_row([_text(r.get(c.get("key"))) for c in cols], False)
        if not rows:
            line("No records for the selected filters.", size=8.5)

    new_page()
    if not pages:
        pages.append([])

    objs: list[bytes] = []

    def add(body: bytes) -> int:
        objs.append(body)
        return len(objs)

    catalog = add(b"<< /Type /Catalog /Pages 2 0 R >>")
    add(b"")  # the page tree, filled in below
    f1 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    f2 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    kids: list[int] = []
    for n, page_ops in enumerate(pages, start=1):
        footer = b"BT /F1 7 Tf %.2f %.2f Td (%s) Tj ET" % (M, M / 2, _bytes(f"Page {n} of {len(pages)}"))
        content = b"\n".join([*page_ops, footer])
        c = add(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(content), content))
        kids.append(add(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>"
                        % (W, H, f1, f2, c)))
    objs[1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (b" ".join(b"%d 0 R" % k for k in kids), len(kids))

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offsets:
        out += b"%010d 00000 n \n" % o
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, catalog, xref)
    return bytes(out)


def from_report(report: dict, *, school_name: str = "") -> bytes:
    return build(report, school_name=school_name)
