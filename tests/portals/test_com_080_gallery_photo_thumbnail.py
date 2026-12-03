"""COM-080: a gallery photo shows as a preview and a thumbnail, not as its address.

The media store answers with a root-relative address when it holds the bytes
itself, and the check that decides "this is a picture" only knew http(s) and
data: URLs. So the form had no preview and the row printed the internal path.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
MODULE = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "RecordsModule.tsx"


def test_the_media_stores_own_address_counts_as_a_picture() -> None:
    source = MODULE.read_text(encoding="utf-8")
    check = re.search(r"function isImageUrl\(.*?\n\}", source, re.S)
    assert check is not None
    assert 'v.startsWith("/api/erp/site/media/")' in check.group(0)


def test_preview_and_row_both_go_through_that_check() -> None:
    source = MODULE.read_text(encoding="utf-8")
    assert 'isImageUrl(r.data[c])' in source
    assert 'isImageUrl(vals[f.key])' in source
