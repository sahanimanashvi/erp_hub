"""WEL-087: a field emptied in an edit stays empty after a refresh.

The form left an empty field out of what it sent and the server merges an update
into the stored record, so the old value came straight back.
"""

from __future__ import annotations

import pathlib

MODULE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "portals" / "principal" / "components" / "RecordsModule.tsx"
)


def test_an_edit_sends_an_emptied_field_as_null() -> None:
    source = MODULE.read_text(encoding="utf-8")
    assert 'if (mode === "edit" && hadValue(initial?.[f.key])) data[f.key] = null;' in source


def test_a_new_record_still_stores_no_empty_keys() -> None:
    source = MODULE.read_text(encoding="utf-8")
    assert 'if (raw === undefined || raw === "") continue;' not in source
    assert 'if (raw === "") {' in source
