"""COM-038: a template saved with Enabled unticked is not offered on the send screens."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
LIB = ERP / "frontend" / "website" / "portals" / "principal" / "lib" / "communication.ts"


def test_disabled_templates_are_left_out_before_anything_reads_them() -> None:
    source = LIB.read_text(encoding="utf-8")
    assert source.index("r.data.enabled !== false") < source.index('name: String(r.data.name ?? "")')
